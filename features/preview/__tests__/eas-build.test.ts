import { execFileBuffered } from '@jini-ai/platform/shell';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProfiles } from '../src/expo-readiness.ts';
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

type Call = { args: string[]; cwd: string; env: Record<string, string>; easJson?: string; appJson?: string; packageJson?: string; core?: string };
let dir: string;
let calls: Call[];
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'eas-build-')); calls = []; });
afterEach(() => rm(dir, { recursive: true, force: true }));

function fake(answer: (call: Call) => { stdout?: string; stderr?: string; ok?: boolean } =
  call => ({ stdout: JSON.stringify(call.args[0] === 'build:view' ? build : [build]) })): EasRunner {
  return async (args, { cwd, env }) => {
    const call: Call = { args: [...args], cwd, env: { ...env } };
    call.easJson = await readFile(join(cwd, 'eas.json'), 'utf8').catch(() => undefined);
    call.appJson = await readFile(join(cwd, 'app.json'), 'utf8').catch(() => undefined);
    call.packageJson = await readFile(join(cwd, 'package.json'), 'utf8').catch(() => undefined);
    if (env.EAS_PROJECT_ROOT) call.core = await readFile(join(env.EAS_PROJECT_ROOT, 'core/rules.ts'), 'utf8').catch(() => undefined);
    calls.push(call);
    const result = answer(call);
    return { ok: result.ok ?? true, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
  };
}
const builds = (run: EasRunner, ...saved: [] | [undefined]) =>
  createEasBuilds({ dataDir: dir, openToken: async () => saved.length ? undefined : token, run });
const signal = new AbortController().signal;

function gate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe('Expo cloud development build', () => {
  it('keeps other credentials and home folders out of the error EAS produced', async () => {
    const stderr = 'API_KEY=plainsecret999 in /Users/dana/code/app/eas.json and /home/dana/.expo with ' + token;
    const run = fake(() => ({ ok: false, stderr }));
    const error = await builds(run).start({ id: 'a1', files: mobile, signal }).catch((error: unknown) => error) as Error;
    expect(error).toBeInstanceOf(EasBuildInputError);
    expect(error.message).toContain('eas.json');
    for (const hidden of ['plainsecret999', 'dana', token]) expect(error.message).not.toContain(hidden);
  });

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
    const blank = await refuse({});
    expect(blank).toBeInstanceOf(EasBuildInputError);
    expect((blank as Error).message).toMatch(/save.*mobile app.*expo\.android\.package.*mobile\/app\.json/i);
    expect((blank as Error).message).not.toMatch(/apps\.add_face/);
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

  it('stages the saved JPEG bytes for Expo', async () => {
    const photo = Buffer.from([255, 216, 255, 217]);
    const run = fake();
    await builds(async (args, options) => {
      expect(await readFile(join(options.env.EAS_PROJECT_ROOT!, 'assets/photo.jpg'))).toEqual(photo);
      return run(args, options);
    }).start({ id: 'a1', files: mobile, assetBytes: { 'assets/photo.jpg': photo }, signal });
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
    expect(start.cwd).toBe(join(start.env.EAS_PROJECT_ROOT!, 'mobile'));
    expect(start.core).toBe(mobile['core/rules.ts']);
    expect(start.env.EXPO_TOKEN).toBe(token);
    expect(JSON.parse(start.easJson ?? '{}')).toEqual({ build: { development: { developmentClient: true, distribution: 'internal', android: { buildType: 'apk' } } } });
    // The staged copy is gone afterwards and the owner's source is untouched.
    await expect(readFile(join(start.cwd, 'app.json'))).rejects.toThrow();
  });

  // Packages the app added with workspace.add_package live outside the source; the cloud build must install them too.
  it('adds the app\'s installed packages to the staged package.json, keeping versions the app already set', async () => {
    await builds(fake()).start({ id: 'a1', files: mobile, signal, packages: { 'date-fns': '4.1.0', expo: '9.9.9' } });
    expect(JSON.parse(calls.at(-1)!.packageJson ?? '{}').dependencies).toEqual({ 'date-fns': '4.1.0', expo: '1', 'expo-dev-client': '1' });
  });

  it('gives the shared core and phone one root install for the inbox', async () => {
    const pin = { '@jini-ai/rn-app-modules': '0.1.1' };
    const dependencies = { expo: '1.0.0', react: '19.3.0', 'react-native': '0.88.1' };
    const files = {
      ...mobile,
      'package.json': JSON.stringify({ dependencies }),
      'mobile/package.json': JSON.stringify({ name: 'inbox-phone', main: 'index.js', dependencies: { 'expo-dev-client': '1' } }),
      'mobile/src/App.tsx': "export { NotificationsInboxView as default } from '@jini-ai/rn-app-modules/notifications';",
      'core/rules.ts': "export { createNotificationsClient } from '@jini-ai/rn-app-modules/notifications/core';",
    };
    const run = fake();
    const refreshLock = vi.fn(async (root: string) => {
      const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
      expect(manifest.workspaces).toEqual(['mobile']);
      const installed = (name: string, version: string) => ({
        version, resolved: 'https://registry.npmjs.org/' + name + '/-/' + name.split('/').at(-1) + '-' + version + '.tgz',
      });
      // Seed a cached resolution graph, then let npm reconcile it against the staged manifests.
      const packages = {
        '': manifest,
        mobile: { name: 'inbox-phone', dependencies: { 'expo-dev-client': '1' } },
        'node_modules/inbox-phone': { resolved: 'mobile', link: true },
        'node_modules/expo': installed('expo', '1.0.0'),
        'node_modules/expo-dev-client': installed('expo-dev-client', '1.0.0'),
        'node_modules/react': installed('react', '19.3.0'),
        'node_modules/react-native': { ...installed('react-native', '0.88.1'), peerDependencies: { react: '^19.3.0' } },
        'node_modules/@jini-ai/rn-app-modules': { ...installed('@jini-ai/rn-app-modules', '0.1.1'), dependencies: { '@jini-ai/core': '^0.7.31' } },
        'node_modules/@jini-ai/core': installed('@jini-ai/core', '0.7.46'),
      };
      await writeFile(join(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }));
      const result = await execFileBuffered('npm', [
        'install', '--package-lock-only', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', join(root, '.npm-cache'),
      ], { cwd: root, signal });
      expect(result.ok, result.stderr).toBe(true);
    });
    await createEasBuilds({ dataDir: dir, openToken: async () => token, refreshLock, run: async (args, options) => {
      const root = options.env.EAS_PROJECT_ROOT!;
      expect(JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).dependencies).toEqual({ ...dependencies, ...pin });
      expect(await readFile(join(options.cwd, 'package.json'), 'utf8')).toBe(files['mobile/package.json']);
      expect(await readFile(join(root, 'core/rules.ts'), 'utf8')).toBe(files['core/rules.ts']);
      expect(await readFile(join(options.cwd, 'src/App.tsx'), 'utf8')).toBe(files['mobile/src/App.tsx']);
      const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'));
      expect(lock.packages[''].dependencies).toEqual({ ...dependencies, ...pin });
      expect(lock.packages.mobile.dependencies).toEqual({ 'expo-dev-client': '1' });
      expect(lock.packages['node_modules/@jini-ai/rn-app-modules'].dependencies).toEqual({ '@jini-ai/core': '^0.7.31' });
      expect(lock.packages['node_modules/@jini-ai/core'].version).toBe('0.7.46');
      expect(Object.keys(lock.packages).filter(path => /(?:^|\/)node_modules\/react$/.test(path))).toEqual(['node_modules/react']);
      return run(args, options);
    } }).start({ id: 'a1', files, signal, packages: pin });
    expect(refreshLock).toHaveBeenCalledTimes(1);
  });

  it('keeps an existing eas.json exactly as it is', async () => {
    const owner = '{"build":{"development":{"developmentClient":true,"channel":"mine"}}}';
    await builds(fake()).start({ id: 'a1', files: { ...mobile, 'mobile/eas.json': owner }, signal });
    expect(calls.at(-1)!.easJson).toBe(owner);
  });

  it('links an Expo project once and reuses its id on the next build', async () => {
    const run = fake(call => call.args[0] === 'init'
      ? { stdout: 'ok' } : { stdout: JSON.stringify(call.args[0] === 'build:view' ? { ...build, status: 'FINISHED' } : [build]) });
    const linked = builds(async (args, options) => {
      if (args[0] === 'init') {
        await writeFile(join(options.cwd, 'app.json'), JSON.stringify({ expo: { ...app.expo, extra: { eas: { projectId: 'proj-123' } } } }));
      }
      return run(args, options);
    });
    await linked.start({ id: 'a1', files: mobile, signal });
    expect(calls.map(call => call.args[0])).toEqual(['init', 'build']);
    calls.length = 0;
    await linked.start({ id: 'a1', files: mobile, signal });
    expect(calls.map(call => call.args[0])).toEqual(['build:view', 'build']);
    expect(JSON.parse(calls[1]!.appJson ?? '{}').expo.extra.eas.projectId).toBe('proj-123');
  });

  it('refuses a second submission while the first is launching, even in another shell for this profile', async () => {
    const entered = gate<void>();
    const release = gate<void>();
    const run = fake();
    const first = builds(async (args, options) => {
      if (args[0] === 'build') { entered.resolve(); await release.promise; }
      return run(args, options);
    }).start({ id: 'a1', files: mobile, signal });
    try {
      await entered.promise;
      await expect(builds(run).start({ id: 'a1', files: mobile, signal })).rejects.toThrow(/already|running/);
    } finally { release.resolve(); await first; }
    expect(calls.filter(call => call.args[0] === 'build')).toHaveLength(1);
  });

  it('requires a matching terminal remote receipt before another build, including after a restart', async () => {
    await builds(fake()).start({ id: 'a1', files: mobile, signal });
    for (const remote of [build, { ...build, status: 'IN_PROGRESS' }, { ...build, status: 'UNKNOWN' },
      { ...build, id: 'wrong', status: 'FINISHED' }]) {
      const flow = builds(fake(() => ({ stdout: JSON.stringify(remote) })));
      await expect(flow.start({ id: 'a1', files: mobile, signal })).rejects.toThrow(EasBuildInputError);
    }
    expect(calls.map(call => call.args[0])).toEqual(['init', 'build', ...Array(4).fill('build:view')]);
  });

  it('counts confirmed starts across apps, survives restart, rolls over by UTC month and ignores refusals', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-31T23:59:00Z'));
      const flow = builds(fake(call => ({ stdout: JSON.stringify(call.args[0] === 'build:view'
        ? { ...build, status: 'FINISHED' } : [build]) })));
      const start = (id: string) => flow.start({ id, files: mobile, signal });
      expect(await flow.usage()).toBe(0);
      await Promise.all([start('a1'), start('a2')]);
      await start('a1');
      await expect(builds(fake(), undefined).start({ id: 'a3', files: mobile, signal })).rejects.toThrow(/token/);
      expect(await builds(fake()).usage()).toBe(3);
      vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
      expect(await flow.usage()).toBe(0);
      await start('a1');
      expect(await flow.usage()).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it('uses one 150-second budget across init and upload and cleans up the timed-out stage', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const uploading = gate<string>();
      const flow = builds(async (args, { cwd, signal }) => {
        if (args[0] === 'init') {
          vi.advanceTimersByTime(60_000);
          return { ok: true, stdout: '', stderr: '' };
        }
        uploading.resolve(cwd);
        return new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      });
      const start = flow.start({ id: 'a1', files: mobile, signal });
      const cwd = await uploading.promise;
      const refused = expect(start).rejects.toThrow(/150 seconds/);
      vi.advanceTimersByTime(90_000);
      await refused;
      await expect(readFile(join(cwd, 'app.json'))).rejects.toThrow();
      expect(await flow.usage()).toBe(0);
      await expect(builds(fake()).start({ id: 'a1', files: mobile, signal })).rejects.toThrow(/check expo.dev/i);
      expect(calls).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it('binds an owner check to the exact unknown submission and rejects a stale acknowledgement', async () => {
    const input = { id: 'a1', files: mobile, signal };
    const lost = () => builds(fake(() => ({ stdout: 'no receipt' })));
    await expect(lost().start(input)).rejects.toThrow(/did not report/);
    const first = await lost().review('a1');
    expect(first.pending).toBeTruthy();
    await expect(lost().status(input)).rejects.toThrow(/check expo.dev/i);
    await expect(lost().start({ ...input, acknowledged: first.pending })).rejects.toThrow(/did not report/);
    const second = await lost().review('a1');
    expect(second.pending).not.toBe(first.pending);
    await expect(builds(fake()).start({ ...input, acknowledged: first.pending })).rejects.toThrow(/check expo.dev/i);
    const restarted = builds(fake());
    await restarted.start({ ...input, acknowledged: second.pending });
    expect(await restarted.review('a1')).toEqual({ used: 1 });
    expect(calls.filter(call => call.args[0] === 'build')).toHaveLength(3);
  });

  it('refuses to overwrite corrupt build history or spend without a reliable previous receipt', async () => {
    const flow = builds(fake());
    await flow.start({ id: 'a1', files: mobile, signal });
    await writeFile(join(dir, 'expo/eas-builds.json'), '{');
    await expect(flow.start({ id: 'a1', files: mobile, signal })).rejects.toThrow(EasBuildInputError);
    expect(calls.filter(call => call.args[0] === 'build')).toHaveLength(1);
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

  const ios = { ...mobile, 'mobile/app.json': JSON.stringify({ expo: { ...app.expo, ios: { bundleIdentifier: 'com.example.demo' }, extra: { eas: { projectId: 'p' } } } }) };
  const targets = (['android', 'ios'] as const).flatMap(platform =>
    (['development', 'preview', 'production'] as const).map(profile => ({ platform, profile })));

  it.each(targets)('builds $platform with the $profile profile and writes only that profile', async ({ platform, profile }) => {
    const result = await builds(fake()).start({ id: 'a1', files: ios, signal, platform, profile });
    expect(result).toMatchObject({ platform, profile });
    expect(calls.at(-1)!.args).toEqual(['build', '--platform', platform, '--profile', profile, '--non-interactive', '--no-wait', '--json']);
    expect(JSON.parse(calls.at(-1)!.easJson ?? '{}')).toEqual({ build: { [profile]: buildProfiles[profile] } });
  });

  it('needs expo-dev-client only for a development build, and a bundle identifier for iOS', async () => {
    const plain = { ...ios, 'mobile/package.json': JSON.stringify({ dependencies: { expo: '1' } }) };
    await expect(builds(fake()).start({ id: 'a1', files: plain, signal, profile: 'preview' })).resolves.toMatchObject({ profile: 'preview' });
    calls.length = 0;
    await expect(builds(fake()).start({ id: 'a2', files: mobile, signal, platform: 'ios' })).rejects.toThrow('expo.ios.bundleIdentifier');
    await expect(builds(fake()).start({ id: 'a2', files: ios, signal, platform: 'windows' })).rejects.toThrow(EasBuildInputError);
    expect(calls).toEqual([]);
  });

  // eas-cli's own wording when --non-interactive has nothing to sign with.
  it.each([
    { platform: 'ios', profile: 'production', stderr: 'Failed to set up credentials.\nCredentials are not set up. Run this command again in interactive mode.' },
    { platform: 'ios', profile: 'preview', stderr: "You're in non-interactive mode. EAS CLI couldn't find any credentials suitable for internal distribution. Run this command again in interactive mode." },
    { platform: 'android', profile: 'production', stderr: 'Generating a new Keystore is not supported in --non-interactive mode' },
  ])('turns missing $platform $profile signing into a next step, and allows a retry', async ({ platform, profile, stderr }) => {
    const flow = builds(fake(() => ({ ok: false, stderr })));
    const error = await flow.start({ id: 'a1', files: ios, signal, platform, profile }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(EasBuildInputError);
    expect((error as Error).message).toContain('eas build:configure');
    expect((error as Error).message).toContain(`eas credentials:configure-build --platform ${platform} --profile ${profile}`);
    expect((error as Error).message.includes('eas device:create')).toBe(platform === 'ios' && profile !== 'production');
    expect((error as Error).message).toContain('Never give Jenzi your Apple password');
    // Signing is set up before any upload, so no build is left unaccounted for.
    expect(await flow.review('a1')).toEqual({ used: 0 });
  });
});
