// jini-first: glue — chooses the npm install root for the staged Expo workspace
import { withoutOwnerDetails } from './phone-bridge.ts';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileBuffered } from '@jini-ai/platform/shell';
import { buildProfiles, buildTarget, buildTargetChoices, expoReadiness, type BuildTarget } from '../expo-readiness.ts';
import { easHistory, EasBuildInputError, type EasBuildStarted } from './eas-history.ts';

export { EasBuildInputError, type EasBuildStarted };

export type EasRunner = (args: readonly string[], options: { cwd: string; env: Record<string, string>; signal: AbortSignal }) =>
  Promise<{ ok: boolean; stdout: string; stderr: string; missing?: boolean; exit?: string }>;

export type EasBuildStatus = { started: false } | ({ started: true; status: string; installUrl?: string } & EasBuildStarted);

export const missingExpoToken = 'Add your Expo access token on the Secrets page first.';
const missingCli = 'The Expo build tool (eas) is not installed on this computer, so Jenzi cannot start a cloud build here yet.';
const expoUrl = /^https:\/\/expo\.dev\//;
const timeoutMs = 150_000;
const terminalStatuses = new Set(['FINISHED', 'ERRORED', 'CANCELED']);
const unknownBuild = 'The previous build has no receipt. Check expo.dev for a running build, then confirm in the Expo page before trying again.';

class EasSigningError extends EasBuildInputError {}
// eas-cli 14.2.0 wording for "--non-interactive has nothing to sign with". Each is raised before any upload.
const noSigning = new RegExp(['Credentials are not set up', 'credentials suitable for internal distribution',
  'Provisioning profile is not configured correctly', 'authentication with an ASC API key is required',
  'API Keys cannot be set up in --non-interactive', 'new Keystore (?:is not supported|cannot be created)',
  'Failed to set up credentials'].join('|'), 'i');
/** “eas credentials” fails in a folder without eas.json, and Jenzi writes one only in its temporary copy. */
function signingStep({ platform, profile }: BuildTarget) {
  const ios = platform === 'ios';
  return `Expo has no ${ios ? 'Apple signing credentials' : 'Android signing key'} for this ${profile} build, and Jenzi cannot create them. ` +
    'Set them up once yourself in a terminal in the app’s mobile folder, after installing its packages (npm install): ' +
    `run “eas build:configure” (it creates eas.json if there is none), ` +
    (ios && profile !== 'production' ? 'then “eas device:create” to register your iPhone (a phone added later needs a new build), ' : '') +
    `then “eas credentials:configure-build --platform ${platform} --profile ${profile}”. If asked, link the existing Expo project. ` +
    (ios ? 'Apple requires a paid Apple Developer account. ' : '') +
    'Then start the build again here. Never give Jenzi your Apple password, here or in chat.';
}

/** The real CLI. EAS reads the token from EXPO_TOKEN, so it never appears in an argument. */
const runEas: EasRunner = async (args, { cwd, env, signal }) => {
  const result = await execFileBuffered('eas', args, { cwd, env, signal, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 });
  const endedBy = (result.error as (Error & { signal?: string | null }) | null)?.signal;
  return { ok: result.ok, stdout: result.stdout, stderr: result.stderr || result.error?.message || '',
    missing: (result.error as NodeJS.ErrnoException | null)?.code === 'ENOENT',
    ...(result.ok ? {} : { exit: endedBy ? 'signal ' + endedBy
      : typeof result.code === 'number' ? 'exit code ' + result.code
      : String(result.code).startsWith('ERR_') ? 'error ' + result.code : 'eas could not be started' }) };
};

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max = 300) => typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;

function json(raw: string): unknown {
  const trimmed = raw.trim();
  for (const start of [0, trimmed.search(/[[{]/)]) {
    if (start < 0) continue;
    try { return JSON.parse(trimmed.slice(start)); } catch { /* the CLI can print a notice before the JSON */ }
  }
}

type RefreshLock = (directory: string, signal: AbortSignal, additions: Readonly<Record<string, readonly string[]>>) => Promise<unknown>;

type Dependencies = Readonly<Record<string, string>>;
type StagedPackages = {
  files: Readonly<Record<string, string>>; stage: string; prefix: string; packages: Dependencies;
  phonePackages: Dependencies; linked: boolean; replacePackages: readonly string[]; signal: AbortSignal; refreshLock?: RefreshLock;
};
type InstallManifest = { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; workspaces?: unknown };

function declaredPackages(manifest: InstallManifest) {
  return { ...manifest.devDependencies, ...manifest.dependencies };
}

function newPackages(pins: Dependencies, manifest: InstallManifest, replace: readonly string[] = [], phone: InstallManifest = {}) {
  const local = declaredPackages(phone);
  const current = declaredPackages(manifest);
  return Object.fromEntries(Object.entries(pins).filter(([name]) =>
    replace.includes(name) || (!Object.hasOwn(local, name) && !Object.hasOwn(current, name))));
}

async function writeManifest(path: string, manifest: InstallManifest, additions: Dependencies) {
  if (Object.keys(additions).length) manifest.dependencies = { ...manifest.dependencies, ...additions };
  await writeFile(path, JSON.stringify(manifest, null, 2) + '\n');
}

/** EAS installs from the shared root when the phone face is an npm workspace. */
async function stagePhoneWorkspace({ files, stage, prefix, packages, phonePackages, replacePackages, signal, refreshLock }: StagedPackages) {
  const root = JSON.parse(files['package.json']!);
  const phonePath = prefix + 'package.json';
  const phone = JSON.parse(files[phonePath] ?? '{}');
  const mobile = prefix.slice(0, -1);
  const additions = newPackages(packages, root, replacePackages, phone);
  const phoneAdditions = newPackages(phonePackages, phone);
  if (refreshLock) root.workspaces ??= [mobile];
  if (Object.keys(phoneAdditions).length) await writeManifest(join(stage, phonePath), phone, phoneAdditions);
  await writeManifest(join(stage, 'package.json'), root, additions);
  await refreshLock?.(stage, signal, { '': Object.keys(additions), [mobile]: Object.keys(phoneAdditions) });
}

async function stagePackages(input: StagedPackages) {
  const { files, stage, prefix, packages, phonePackages, linked, signal, refreshLock } = input;
  const createLock = linked && !Object.hasOwn(files, 'package-lock.json');
  if (!createLock && !Object.keys({ ...packages, ...phonePackages }).length) return;
  if (prefix && Object.hasOwn(files, 'package.json')) return stagePhoneWorkspace(input);
  const path = prefix + 'package.json';
  const manifest = JSON.parse(files[path] ?? '{}');
  const additions = newPackages({ ...packages, ...phonePackages }, manifest);
  await writeManifest(join(stage, path), manifest, additions);
  await refreshLock?.(join(stage, prefix), signal, { '': Object.keys(additions) });
}

/**
 * Starts EAS cloud builds for an app's mobile face. A temporary copy of the saved source is staged,
 * so nothing is written back to the app, and only the Expo token from Secrets reaches EAS, as EXPO_TOKEN.
 */
export function createEasBuilds({ dataDir, openToken, run = runEas, refreshLock }: {
  dataDir: string; openToken: (appId: string) => Promise<string | undefined>; run?: EasRunner;
  refreshLock?: RefreshLock;
}) {
  const { read, save, exclusive, usage, review } = easHistory(dataDir);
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
  async function succeed(token: string, args: readonly string[], options: { cwd: string; signal: AbortSignal; stage?: string; signing?: BuildTarget }, what: string) {
    const { signal, cwd, stage, signing } = options;
    signal.throwIfAborted();
    // Run EAS from the mobile manifest but archive the shared root containing core/ too.
    const env = { ...environment(token), ...(stage ? { EAS_PROJECT_ROOT: stage } : {}) };
    const result = await run(args, { cwd, signal, env });
    if (!result.ok) signal.throwIfAborted();
    if (result.missing) throw new EasBuildInputError(missingCli);
    if (!result.ok) {
      // Redact the whole text first: a cut could leave half a credential with nothing to recognise it by.
      const detail = withoutOwnerDetails((result.stderr || result.stdout).split(token).join('[token]')).trim().slice(-400);
      if (signing && noSigning.test(result.stderr + result.stdout)) {
        throw new EasSigningError(`${signingStep(signing)}${detail ? ' Expo said: ' + detail : ''}`);
      }
      throw new EasBuildInputError(`${what}${result.exit ? ` (${result.exit})` : ''}${detail ? ' ' + detail : ''}`);
    }
    return result.stdout;
  }

  /** packages: exact pins the app installed with workspace.add_package; the cloud build installs them too. */
  type Start = { id: string; files: Readonly<Record<string, string>>; assetBytes?: Readonly<Record<string, Uint8Array>>; signal: AbortSignal; acknowledged?: string; linked?: boolean; packages?: Readonly<Record<string, string>>; phonePackages?: Readonly<Record<string, string>>; replacePackages?: readonly string[];
    platform?: unknown; profile?: unknown };
  /** The status check, init and upload share one deadline. Keep the lock through staging cleanup. */
  function start(input: Start) {
    return exclusive(input.id, async () => {
      input.signal.throwIfAborted();
      const deadline = new AbortController();
      const timer = setTimeout(() => deadline.abort(new EasBuildInputError(
        'Expo did not respond within 150 seconds. Check expo.dev before retrying in case the build started.')), timeoutMs);
      try {
        return await submit({ ...input, signal: AbortSignal.any([input.signal, deadline.signal]) });
      } catch (error) {
        if (deadline.signal.aborted) throw deadline.signal.reason;
        throw error;
      } finally { clearTimeout(timer); }
    });
  }

  async function submit({ id, files, assetBytes, signal, acknowledged, packages = {}, phonePackages = {}, replacePackages = [], linked = false, ...wanted }: Start): Promise<EasBuildStarted> {
    const target = buildTarget(wanted);
    if (!target) throw new EasBuildInputError(buildTargetChoices);
    const { platform, profile } = target;
    const appIdField = platform === 'ios' ? 'expo.ios.bundleIdentifier' : 'expo.android.package';
    // An empty planning workspace has no manifest yet, and adding another face requires saved source.
    if (Object.keys(files).length === 0) {
      throw new EasBuildInputError('Save the mobile app in the workspace first. Then set ' + appIdField + ' in mobile/app.json before starting a build.');
    }
    const readiness = expoReadiness(files, { ...packages, ...phonePackages });
    if (!readiness) throw new EasBuildInputError('This app has no mobile app yet. Add the Expo face first (apps.add_face, face mobile), then start the build.');
    if (platform === 'ios' ? !readiness.iosBundleIdentifier : !readiness.androidPackage) throw new EasBuildInputError(`Set ${appIdField} in ${readiness.root === 'project root' ? 'app.json' : readiness.root + 'app.json'} (for example com.yourname.yourapp), save it, then start the build.`);
    if (profile === 'development' && !readiness.development) throw new EasBuildInputError('Add expo-dev-client to the mobile app’s package.json dependencies, save it, then start the build. A development build needs it.');
    const token = await tokenOrRefuse(id);
    const prefix = readiness.root === 'project root' ? '' : readiness.root;
    const saved = (await read())[id] ?? {};
    if (saved.pending !== acknowledged) throw new EasBuildInputError(unknownBuild);
    if (saved.last) {
      const previous = await checkBuild(saved.last, { token, signal });
      if (!previous.started || !terminalStatuses.has(previous.status)) {
        throw new EasBuildInputError('The previous Expo build is still running or its status is unknown. Check its status before starting another.');
      }
    }
    const stage = await mkdtemp(join(tmpdir(), 'jenzi-eas-'));
    try {
      for (const [path, content] of Object.entries({ ...files, ...assetBytes })) {
        if (path.includes('\\') || /^[A-Za-z]:/.test(path) || path.startsWith('/') || path.split('/').includes('..')) continue;
        await mkdir(dirname(join(stage, path)), { recursive: true });
        await writeFile(join(stage, path), content);
      }
      const cwd = prefix ? join(stage, prefix.slice(0, -1)) : stage;
      // The owner's eas.json is never opened. Only when there is none does the staged copy get a minimal file with the chosen profile.
      if (!Object.hasOwn(files, prefix + 'eas.json')) {
        await writeFile(join(cwd, 'eas.json'), JSON.stringify({ build: { [profile]: buildProfiles[profile] } }, null, 2));
      }
      await stagePackages({ files, stage, prefix, packages, phonePackages, replacePackages, linked, signal, refreshLock });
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
        await succeed(token, ['init', '--non-interactive', '--force'], { cwd, signal, stage }, 'Expo could not link this app to an Expo project.');
        const linked = JSON.parse(await readFile(appPath, 'utf8')).expo?.extra?.eas;
        projectId = object(linked) ? text(linked.projectId, 100) : undefined;
        if (projectId) await save(id, { projectId });
      }
      signal.throwIfAborted();
      // Upload can succeed even if the CLI times out or this shell exits before saving the
      // receipt. Only a matching owner acknowledgement may replace an unresolved launch.
      await save(id, { pending: randomUUID() });
      // The Android development build reports EAS errors unchanged.
      const signing = platform === 'android' && profile === 'development' ? undefined : target;
      const out = await succeed(token, ['build', '--platform', platform, '--profile', profile, '--non-interactive', '--no-wait', '--json'],
        { cwd, signal, stage, signing }, 'Expo could not start the build.').catch(async (error: unknown) => {
        // Signing is resolved before the upload, so no unknown build needs an owner check.
        if (error instanceof EasSigningError) await save(id, { pending: undefined });
        throw error;
      });
      const parsed = json(out);
      const first = Array.isArray(parsed) ? parsed[0] : parsed;
      const buildId = object(first) ? text(first.id, 100) : undefined;
      const url = object(first) ? buildLink(first) : undefined;
      if (!object(first) || !buildId || !url) throw new EasBuildInputError('Expo did not report a build. Open expo.dev to check whether it started.');
      const started: EasBuildStarted = { buildId, url, startedAt: new Date().toISOString(), ...target };
      await save(id, { last: started });
      return started;
    } finally { await rm(stage, { recursive: true, force: true }); }
  }

  async function status({ id, signal }: { id: string; signal: AbortSignal }): Promise<EasBuildStatus> {
    const saved = (await read())[id];
    if (saved?.pending) throw new EasBuildInputError(unknownBuild);
    const last = saved?.last;
    if (!last) return { started: false };
    return checkBuild(last, { token: await tokenOrRefuse(id), signal });
  }

  async function checkBuild(last: EasBuildStarted, { token, signal }: { token: string; signal: AbortSignal }): Promise<EasBuildStatus> {
    const cwd = await mkdtemp(join(tmpdir(), 'jenzi-eas-status-'));
    try {
      const parsed = json(await succeed(token, ['build:view', last.buildId, '--json'], { cwd, signal }, 'Expo could not read the build status.'));
      const build = object(parsed) ? parsed : {};
      if (build.id !== last.buildId) throw new EasBuildInputError('Expo did not identify the saved build. Check expo.dev before retrying.');
      const artifacts = object(build.artifacts) ? build.artifacts : {};
      const installUrl = text(artifacts.buildUrl, 400);
      return { started: true, ...last, status: text(build.status, 40) ?? 'UNKNOWN', ...(installUrl && expoUrl.test(installUrl) ? { installUrl } : {}) };
    } finally { await rm(cwd, { recursive: true, force: true }); }
  }

  return { start, status, usage, review };
}
