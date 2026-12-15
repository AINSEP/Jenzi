import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { execFileBuffered } from '@jini-ai/platform/shell';
import { buildProfiles, expoReadiness } from '../expo-readiness.ts';

/** A refusal the owner or agent can act on. The shell maps it to its normal tool-input error. */
export class EasBuildInputError extends Error {}

export type EasRunner = (args: readonly string[], options: { cwd: string; env: Record<string, string>; signal: AbortSignal }) =>
  Promise<{ ok: boolean; stdout: string; stderr: string; missing?: boolean }>;

export type EasBuildStarted = { buildId: string; url: string; startedAt: string; platform: 'android'; profile: 'development' };
export type EasBuildStatus = { started: false } | ({ started: true; status: string; installUrl?: string } & EasBuildStarted);

export const missingExpoToken = 'Add your Expo access token on the Secrets page first.';
const missingCli = 'The Expo build tool (eas) is not installed on this computer, so Jenzi cannot start a cloud build here yet.';
const expoUrl = /^https:\/\/expo\.dev\//;

/** The real CLI. EAS reads the token from EXPO_TOKEN, so it never appears in an argument. */
const runEas: EasRunner = async (args, { cwd, env, signal }) => {
  const result = await execFileBuffered('eas', args, { cwd, env, signal, timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
  return { ok: result.ok, stdout: result.stdout, stderr: result.stderr || result.error?.message || '',
    missing: (result.error as NodeJS.ErrnoException | null)?.code === 'ENOENT' };
};

type Saved = { projectId?: string; last?: EasBuildStarted };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max = 300) => typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;

function json(raw: string): unknown {
  const trimmed = raw.trim();
  for (const start of [0, trimmed.search(/[[{]/)]) {
    if (start < 0) continue;
    try { return JSON.parse(trimmed.slice(start)); } catch { /* the CLI can print a notice before the JSON */ }
  }
}

/**
 * Starts EAS cloud development builds for an app's mobile face. A temporary copy of the saved source is staged,
 * so nothing is written back to the app, and only the Expo token from Secrets reaches EAS, as EXPO_TOKEN.
 */
export function createEasBuilds({ dataDir, openToken, run = runEas }: {
  dataDir: string; openToken: (appId: string) => Promise<string | undefined>; run?: EasRunner;
}) {
  const file = join(dataDir, 'expo', 'eas-builds.json');
  const read = async (): Promise<Record<string, Saved>> => {
    const value = json(await readFile(file, 'utf8').catch(() => '{}'));
    return object(value) ? value as Record<string, Saved> : {};
  };
  const save = async (id: string, change: Saved) => {
    const all = await read();
    await mkdir(dirname(file), { recursive: true });
    await writeJsonFileAtomicAsync({ filePath: file, data: { ...all, [id]: { ...all[id], ...change } } }, { mode: 0o600 });
  };
  const environment = (token: string) => ({
    ...(process.env.PATH ? { PATH: process.env.PATH } : {}), ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
    EXPO_TOKEN: token, CI: '1', EAS_NO_VCS: '1', EXPO_NO_TELEMETRY: '1',
  });
  const tokenOrRefuse = async (id: string) => (await openToken(id)) ?? ((): never => { throw new EasBuildInputError(missingExpoToken); })();
  const buildLink = (build: Record<string, unknown>) => {
    const given = text(build.buildDetailsPageUrl, 400);
    if (given && expoUrl.test(given)) return given;
    const project = object(build.project) ? build.project : {};
    const account = object(project.ownerAccount) ? text(project.ownerAccount.name) : undefined;
    const slug = text(project.slug);
    const id = text(build.id);
    return account && slug && id ? `https://expo.dev/accounts/${account}/projects/${slug}/builds/${id}` : undefined;
  };

  /** EAS prints its own error text. The token is removed from anything shown, and only the tail is kept. */
  async function succeed(token: string, args: readonly string[], options: { cwd: string; signal: AbortSignal }, what: string) {
    const result = await run(args, { ...options, env: environment(token) });
    if (result.missing) throw new EasBuildInputError(missingCli);
    if (!result.ok) {
      const detail = (result.stderr || result.stdout).split(token).join('[token]').trim().slice(-400);
      throw new EasBuildInputError(`${what}${detail ? ' ' + detail : ''}`);
    }
    return result.stdout;
  }

  async function start({ id, files, signal }: { id: string; files: Readonly<Record<string, string>>; signal: AbortSignal }): Promise<EasBuildStarted> {
    const readiness = expoReadiness(files);
    if (!readiness) throw new EasBuildInputError('This app has no mobile app yet. Add the Expo face first (apps.add_face, face mobile), then start the build.');
    if (!readiness.androidPackage) throw new EasBuildInputError(`Set expo.android.package in ${readiness.root === 'project root' ? 'app.json' : readiness.root + 'app.json'} (for example com.yourname.yourapp), save it, then start the build.`);
    if (!readiness.development) throw new EasBuildInputError('Add expo-dev-client to the mobile app’s package.json dependencies, save it, then start the build. A development build needs it.');
    const token = await tokenOrRefuse(id);
    const prefix = readiness.root === 'project root' ? '' : readiness.root;
    const saved = (await read())[id] ?? {};
    const stage = await mkdtemp(join(tmpdir(), 'jenzi-eas-'));
    try {
      for (const [path, content] of Object.entries(files)) {
        if (path.startsWith('/') || path.split('/').includes('..')) continue;
        await mkdir(dirname(join(stage, path)), { recursive: true });
        await writeFile(join(stage, path), content);
      }
      const cwd = prefix ? join(stage, prefix.slice(0, -1)) : stage;
      // The owner's eas.json is never opened. Only when there is none does the staged copy get a minimal development profile.
      if (!Object.hasOwn(files, prefix + 'eas.json')) {
        await writeFile(join(cwd, 'eas.json'), JSON.stringify({ build: { development: buildProfiles.development } }, null, 2));
      }
      await writeFile(join(stage, '.easignore'), 'node_modules\n');
      const appPath = join(cwd, 'app.json');
      const withProject = async (projectId: string) => {
        const config = JSON.parse(await readFile(appPath, 'utf8'));
        const expo = object(config.expo) ? config.expo : {};
        const extra = object(expo.extra) ? expo.extra : {};
        const eas = object(extra.eas) ? extra.eas : {};
        await writeFile(appPath, JSON.stringify({ ...config, expo: { ...expo, extra: { ...extra, eas: { ...eas, projectId } } } }));
      };
      let projectId = readiness.projectId ? undefined : saved.projectId;
      if (projectId) await withProject(projectId);
      else if (!readiness.projectId) {
        await succeed(token, ['init', '--non-interactive', '--force'], { cwd, signal }, 'Expo could not link this app to an Expo project.');
        const linked = JSON.parse(await readFile(appPath, 'utf8')).expo?.extra?.eas;
        projectId = object(linked) ? text(linked.projectId, 100) : undefined;
        if (projectId) await save(id, { projectId });
      }
      signal.throwIfAborted();
      const out = await succeed(token, ['build', '--platform', 'android', '--profile', 'development', '--non-interactive', '--no-wait', '--json'],
        { cwd, signal }, 'Expo could not start the build.');
      const parsed = json(out);
      const first = Array.isArray(parsed) ? parsed[0] : parsed;
      const buildId = object(first) ? text(first.id, 100) : undefined;
      const url = object(first) ? buildLink(first) : undefined;
      if (!object(first) || !buildId || !url) throw new EasBuildInputError('Expo did not report a build. Open expo.dev to check whether it started.');
      const started: EasBuildStarted = { buildId, url, startedAt: new Date().toISOString(), platform: 'android', profile: 'development' };
      await save(id, { last: started });
      return started;
    } finally { await rm(stage, { recursive: true, force: true }); }
  }

  async function status({ id, signal }: { id: string; signal: AbortSignal }): Promise<EasBuildStatus> {
    const last = (await read())[id]?.last;
    if (!last) return { started: false };
    const token = await tokenOrRefuse(id);
    const cwd = await mkdtemp(join(tmpdir(), 'jenzi-eas-status-'));
    try {
      const parsed = json(await succeed(token, ['build:view', last.buildId, '--json'], { cwd, signal }, 'Expo could not read the build status.'));
      const build = object(parsed) ? parsed : {};
      const artifacts = object(build.artifacts) ? build.artifacts : {};
      const installUrl = text(artifacts.buildUrl, 400);
      return { started: true, ...last, status: text(build.status, 40) ?? 'UNKNOWN', ...(installUrl && expoUrl.test(installUrl) ? { installUrl } : {}) };
    } finally { await rm(cwd, { recursive: true, force: true }); }
  }

  return { start, status };
}
