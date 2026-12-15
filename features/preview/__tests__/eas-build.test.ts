import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEasBuilds, EasBuildInputError, type EasRunner } from '../src/server/eas-build.ts';

const token = 'expo-token-SECRET-1234567890';
const app = { expo: { name: 'Demo', slug: 'demo', android: { package: 'com.example.demo' } } };
const mobile = {
  'mobile/app.json': JSON.stringify(app),
  'mobile/package.json': JSON.stringify({ dependencies: { expo: '1', 'expo-dev-client': '1' } }),
  'mobile/src/App.tsx': 'export default function App() { return null; }',
  'core/rules.ts': 'export const rule = 1;',
};
const build = { id: 'b-1', status: 'NEW', project: { slug: 'demo', ownerAccount: { name: 'octo' } } };

type Call = { args: string[]; cwd: string; env: Record<string, string>; easJson?: string; appJson?: string };
let dir: string;
let calls: Call[];
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'eas-build-')); calls = []; });
afterEach(() => rm(dir, { recursive: true, force: true }));

function fake(answer: (call: Call) => { stdout?: string; stderr?: string; ok?: boolean } = () => ({ stdout: JSON.stringify([build]) })): EasRunner {
  return async (args, { cwd, env }) => {
    const call: Call = { args: [...args], cwd, env: { ...env } };
    call.easJson = await readFile(join(cwd, 'eas.json'), 'utf8').catch(() => undefined);
    call.appJson = await readFile(join(cwd, 'app.json'), 'utf8').catch(() => undefined);
    calls.push(call);
    const result = answer(call);
    return { ok: result.ok ?? true, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
  };
}
const builds = (run: EasRunner, ...saved: [] | [undefined]) =>
  createEasBuilds({ dataDir: dir, openToken: async () => saved.length ? undefined : token, run });
const signal = new AbortController().signal;

describe('Expo cloud development build', () => {
  it('selects the app credential on both start and status', async () => {
    const calls: string[] = [];
    const service = createEasBuilds({ dataDir: dir, run: fake(), openToken: async id => { calls.push(id); return token; } });
    await service.start({ id: 'a1', files: mobile, signal });
    await service.status({ id: 'a1', signal });
    expect(calls).toEqual(['a1', 'a1']);
  });

  it('refuses with the exact fix, and never runs EAS, when the app is not ready', async () => {
    const run = fake();
    const refuse = (files: Record<string, string>) => builds(run).start({ id: 'a1', files, signal }).catch((error: unknown) => error);
    const none = await refuse({ 'web/src/App.jsx': 'x' });
    expect(none).toBeInstanceOf(EasBuildInputError);
    expect((none as Error).message).toMatch(/no mobile app/i);
    const noPackage = await refuse({ ...mobile, 'mobile/app.json': JSON.stringify({ expo: { name: 'Demo', slug: 'demo' } }) });
    expect((noPackage as Error).message).toContain('expo.android.package');
    const noClient = await refuse({ ...mobile, 'mobile/package.json': JSON.stringify({ dependencies: { expo: '1' } }) });
    expect((noClient as Error).message).toContain('expo-dev-client');
    expect(calls).toEqual([]);
  });

  it('tells the owner to add the Expo token on the Secrets page when none is saved', async () => {
    const error = await builds(fake(), undefined).start({ id: 'a1', files: mobile, signal }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(EasBuildInputError);
    expect((error as Error).message).toBe('Add your Expo access token on the Secrets page first.');
    expect(calls).toEqual([]);
  });

  it('starts one Android development build from a staged copy with a minimal eas.json and the token only in the environment', async () => {
    const result = await builds(fake()).start({ id: 'a1', files: mobile, signal });
    expect(result).toMatchObject({ buildId: 'b-1', url: 'https://expo.dev/accounts/octo/projects/demo/builds/b-1', platform: 'android', profile: 'development' });
    expect(JSON.stringify(result)).not.toContain(token);
    // No project id yet, so EAS links one first, then starts the build.
    expect(calls.map(call => call.args.slice(0, 2).join(' '))).toEqual(['init --non-interactive', 'build --platform']);
    const start = calls.at(-1)!;
    expect(start.args).toEqual(['build', '--platform', 'android', '--profile', 'development', '--non-interactive', '--no-wait', '--json']);
    expect(start.cwd.endsWith('/mobile')).toBe(true);
    expect(start.env.EXPO_TOKEN).toBe(token);
    expect(JSON.parse(start.easJson ?? '{}')).toEqual({ build: { development: { developmentClient: true, distribution: 'internal', android: { buildType: 'apk' } } } });
    // The staged copy is gone afterwards and the owner's source is untouched.
    await expect(readFile(join(start.cwd, 'app.json'))).rejects.toThrow();
  });

  it('keeps an existing eas.json exactly as it is', async () => {
    const owner = '{"build":{"development":{"developmentClient":true,"channel":"mine"}}}';
    await builds(fake()).start({ id: 'a1', files: { ...mobile, 'mobile/eas.json': owner }, signal });
    expect(calls.at(-1)!.easJson).toBe(owner);
  });

  it('links an Expo project once and reuses its id on the next build', async () => {
    const run = fake(call => call.args[0] === 'init'
      ? { stdout: 'ok' } : { stdout: JSON.stringify([build]) });
    const linked = builds(async (args, options) => {
      if (args[0] === 'init') {
        const { writeFile } = await import('node:fs/promises');
        await writeFile(join(options.cwd, 'app.json'), JSON.stringify({ expo: { ...app.expo, extra: { eas: { projectId: 'proj-123' } } } }));
      }
      return run(args, options);
    });
    await linked.start({ id: 'a1', files: mobile, signal });
    expect(calls.map(call => call.args[0])).toEqual(['init', 'build']);
    calls.length = 0;
    await linked.start({ id: 'a1', files: mobile, signal });
    expect(calls.map(call => call.args[0])).toEqual(['build']);
    expect(JSON.parse(calls[0]!.appJson ?? '{}').expo.extra.eas.projectId).toBe('proj-123');
  });

  it('never returns the token, even when EAS echoes it in an error', async () => {
    const error = await builds(fake(() => ({ ok: false, stderr: 'Unauthorized for ' + token }))).start({ id: 'a1', files: { ...mobile, 'mobile/app.json': JSON.stringify({ expo: { ...app.expo, extra: { eas: { projectId: 'p' } } } }) }, signal })
      .catch((cause: unknown) => cause);
    expect((error as Error).message).not.toContain(token);
    expect((error as Error).message).toContain('Unauthorized');
  });

  it('reads the last build status through EAS', async () => {
    const withProject = { ...mobile, 'mobile/app.json': JSON.stringify({ expo: { ...app.expo, extra: { eas: { projectId: 'p' } } } }) };
    const flow = builds(fake(call => call.args[0] === 'build:view'
      ? { stdout: JSON.stringify({ ...build, status: 'FINISHED', artifacts: { buildUrl: 'https://expo.dev/artifacts/eas/x.apk' } }) }
      : { stdout: JSON.stringify([build]) }));
    expect(await flow.status({ id: 'a1', signal })).toEqual({ started: false });
    await flow.start({ id: 'a1', files: withProject, signal });
    const status = await flow.status({ id: 'a1', signal });
    expect(status).toMatchObject({ started: true, buildId: 'b-1', status: 'FINISHED', url: 'https://expo.dev/accounts/octo/projects/demo/builds/b-1', installUrl: 'https://expo.dev/artifacts/eas/x.apk' });
    expect(calls.at(-1)!.args).toEqual(['build:view', 'b-1', '--json']);
  });
});
