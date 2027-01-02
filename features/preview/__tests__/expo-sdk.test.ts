import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PreviewPhoneRunner } from '../src/server/expo-host.ts';
import { expoPreview, fakeNpm, type FakePackage } from './expo-fake-npm.ts';

const version = '2.0.0';
const catalog = { 'expo-audio': '~1.0.0', 'expo-camera': '~1.1.0', 'expo-font': '~1.0.0', 'expo-peer': '~1.2.0', 'expo-extra': '~1.0.0',
  'expo-device': '~1.0.0', 'react-native-view-shot': '1.0.0', 'expo-hidden': '~1.0.0' };
const registry: Record<string, FakePackage> = {
  // npm nests expo-font under expo, as it does for the real one.
  expo: { dependencies: { 'expo-font': '~1.0.0' }, nests: ['expo-font'] },
  'expo-font': {}, 'expo-device': {}, 'react-native-view-shot': {}, 'expo-audio': {}, 'expo-extra': {}, 'expo-hidden': {},
  'expo-peer': { version: '1.2.3' },
  'expo-camera': { version: '1.1.7', peerDependencies: { 'expo-peer': '*', 'expo-extra': '*' },
    peerDependenciesMeta: { 'expo-extra': { optional: true } }, files: ['ios/Zxing.xcframework/zxing', 'build/index.js'] },
};
const first = ['expo', 'expo-device', 'expo-font', 'react-native-view-shot'];
const signal = new AbortController().signal;

let root: string, data: string, work: string;
let npm: Awaited<ReturnType<typeof fakeNpm>>;
let open: ReturnType<typeof expoPreview>[];
const preview = (options?: Parameters<typeof expoPreview>[3]) => {
  const made = expoPreview(data, join(root, 'template'), version, options);
  open.push(made);
  return made;
};
const packagesIn = async (modules: string) => (await readdir(modules)).filter(name => !name.startsWith('.')).sort();
const copies = async () => (await readdir(work)).filter(name => /^sdk-2\.0\.0(?:-|$)/.test(name));

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'jenzi-expo-sdk-')));
  data = join(root, 'data'); work = join(data, 'expo'); open = [];
  await mkdir(join(root, 'template'), { recursive: true });
  npm = await fakeNpm(root, { registry, catalog });
  vi.stubEnv('PATH', npm.bin);
});
afterEach(async () => {
  await rm(join(root, 'hold'), { force: true });
  await Promise.all(open.map(made => made.close()));
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe('the first download', () => {
  it('holds the core packages and what they need, and still offers the whole catalog', async () => {
    const expo = preview();
    expect(Object.keys(await expo.sharedPackages([]))).toContain('expo');
    await expo.expoDownload.start('expo', 'app', () => {}).done;
    expect(await expo.expoDownload.status('expo')).toEqual({ state: 'installed' });
    expect(await packagesIn(await expo.sdkModules())).toEqual(first);
    expect(await expo.sharedPackages([])).toEqual({ ...catalog, expo: version });
    expect([...await expo.goModules()].sort()).toEqual(Object.keys(catalog).sort());
  });

  it('is never started by an add-on, an export or a build', async () => {
    const expo = preview();
    await expo.addPackages(['expo-camera']);
    await expo.sharedRequirements(['expo-camera']);
    expect(await npm.calls()).toEqual([]);
    expect(await expo.installed()).toBe(false);
  });
});

describe('an add-on', () => {
  const installed = async () => { const expo = preview(); await expo.installApproved(signal); return expo; };

  it('arrives at the catalog version with its peers and without native libraries', async () => {
    const expo = await installed();
    await expo.addPackages(['expo-camera', 'not-in-the-catalog']);
    const modules = await expo.sdkModules();
    expect(await packagesIn(modules)).toEqual([...first, 'expo-camera', 'expo-extra', 'expo-peer'].sort());
    expect((await npm.calls()).at(-1)!.wanted).toMatchObject({ 'expo-camera': '~1.1.0', 'expo-peer': '~1.2.0' });
    expect((await readdir(join(modules, 'expo-camera'))).sort()).toEqual(['build', 'ios', 'package.json']);
    expect(await readdir(join(modules, 'expo-camera/ios'))).toEqual([]);
    const calls = (await npm.calls()).length;
    await expo.addPackages(['expo-camera']);
    expect((await npm.calls()).length).toBe(calls);
  });

  it('gives an export its exact version and required peers, though the app never opened a preview', async () => {
    const expo = await installed();
    expect(await expo.sharedRequirements(['expo-camera', 'not-in-the-catalog'])).toEqual({ 'expo-camera': '1.1.7', 'expo-peer': '1.2.3' });
  });

  it('asked for by two apps at once is installed for both, across two Jenzi processes', async () => {
    const one = await installed();
    const two = preview();
    await Promise.all([one.addPackages(['expo-audio']), two.addPackages(['expo-camera']), one.addPackages(['expo-audio'])]);
    for (const expo of [one, two]) {
      expect(await packagesIn(await expo.sdkModules())).toEqual(expect.arrayContaining([...first, 'expo-audio', 'expo-camera', 'expo-peer']));
    }
  });

  it('that fails without internet names itself, changes nothing and works on the next try', async () => {
    const expo = await installed();
    const before = await expo.sdkModules();
    await writeFile(join(root, 'offline'), '');
    await expect(expo.addPackages(['expo-camera'])).rejects.toThrow('Could not download expo-camera for the phone preview. Check the internet connection, then try again.');
    expect(await expo.sdkModules()).toBe(before);
    expect(await packagesIn(before)).toEqual(first);
    expect(await expo.installed()).toBe(true);
    expect((await readdir(work)).sort()).toEqual(['sdk-2.0.0']);
    await rm(join(root, 'offline'));
    await expo.addPackages(['expo-camera']);
    expect(await packagesIn(await expo.sdkModules())).toContain('expo-camera');
  });

  it('interrupted half way leaves the working copy, and the next request starts clean', async () => {
    const expo = await installed();
    const before = await expo.sdkModules();
    await writeFile(join(root, 'hold'), '');
    const stop = new AbortController();
    const adding = expo.addPackages(['expo-camera'], stop.signal);
    await vi.waitFor(async () => expect((await npm.calls()).at(-1)!.wanted).toHaveProperty('expo-camera'));
    stop.abort();
    await expect(adding).rejects.toThrow();
    expect(await expo.sdkModules()).toBe(before);
    // What a killed Jenzi would leave: a staging folder that never finished.
    await mkdir(join(work, 'sdk-2.0.0.next/node_modules/expo-camera'), { recursive: true });
    await rm(join(root, 'hold'));
    await expo.addPackages(['expo-camera']);
    expect(await packagesIn(await expo.sdkModules())).toContain('expo-peer');
  });
});

describe('a phone preview', () => {
  type Opened = { modules: string; cwd: string };
  /** Runs each preview until it is stopped. `bundle` stands in for Metro's bundle check. */
  function phones(bundle: (opened: Opened) => Promise<void> = async () => {}) {
    const opened: Opened[] = [];
    const runPhone: PreviewPhoneRunner = async ({ stage, signal, send }) => {
      const { cwd, cli } = await stage({ signal });
      const entry = { modules: dirname(dirname(dirname(cli))), cwd };
      opened.push(entry);
      await bundle(entry);
      send('exp://192.0.2.10:8081');
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    };
    return { opened, expo: preview({ runPhone }) };
  }
  const start = (expo: ReturnType<typeof expoPreview>, id: string, packages: string[]) => {
    const view = new AbortController();
    let ready!: () => void;
    const shown = new Promise<void>(resolve => { ready = resolve; });
    const done = expo.phone.open({ id, signal: view.signal, send: ready, prepare: async () => ({ app: { name: id }, layout: 'src',
      files: { 'src/App.tsx': 'export default null;' }, revision: 'r1', packages }) });
    return { shown: () => Promise.race([shown, done]), done, stop: async () => { view.abort(); await done; } };
  };

  it('fetches what its app needs first and says so', async () => {
    const { expo, opened } = phones();
    await expo.installApproved(signal);
    await writeFile(join(root, 'hold'), '');
    const app = start(expo, 'app', ['expo-camera']);
    await vi.waitFor(() => expect(expo.phone.downloading('app')).toEqual(['expo-camera']));
    expect(expo.phone.downloading('other')).toEqual([]);
    await rm(join(root, 'hold'));
    await app.shown();
    expect(expo.phone.downloading('app')).toEqual([]);
    expect(await packagesIn(opened[0]!.modules)).toContain('expo-camera');
    await app.stop();
  });

  it('keeps its own copy of the SDK while another app gets an add-on', async () => {
    const { expo, opened } = phones();
    await expo.installApproved(signal);
    const app = start(expo, 'app', []);
    await app.shown();
    const { modules, cwd } = opened[0]!;
    const before = await readdir(modules, { recursive: true });
    await expo.addPackages(['expo-camera']);
    await expo.tidy.run();
    expect(await expo.sdkModules()).not.toBe(modules);
    expect(await realpath(join(cwd, 'node_modules'))).toBe(modules);
    expect(await readdir(modules, { recursive: true })).toEqual(before);
    expect(expo.phone.status('app')).toBe('ready');
    await app.stop();
  });

  it('fetches a package that only Metro could name, then builds again', async () => {
    const { expo, opened } = phones(async ({ modules }) => {
      if (!(await readdir(modules)).includes('expo-hidden')) throw new Error('The Android bundle did not compile: Unable to resolve "expo-hidden" from "node_modules/library/index.js"');
    });
    await expo.installApproved(signal);
    const app = start(expo, 'app', []);
    await app.shown();
    expect(opened).toHaveLength(2);
    await app.stop();
  });

  it('asks for a restart, with the package already fetched, when an edit needs a new one', async () => {
    const expo = preview({ runPhone: async ({ stage, signal, send }) => {
      await stage({ signal });
      send('exp://192.0.2.10:8081', undefined, 'http://127.0.0.1:1');
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    } });
    await expo.installApproved(signal);
    const view = new AbortController();
    let edited = false;
    const failures: unknown[] = [];
    const updates: { type: string; restartRequired?: boolean }[] = [];
    await new Promise<void>(shown => {
      void expo.phone.open({ id: 'app', signal: view.signal, send: () => shown(), onChecked: () => {}, update: frame => { updates.push(frame as never); },
        onFailure: (_revision, error) => { failures.push(error); },
        prepare: async () => ({ app: { name: 'app' }, layout: 'src', files: { 'src/App.tsx': edited ? 'export const a = 1;' : 'export {};' },
          revision: edited ? 'r2' : 'r1', packages: edited ? ['expo-camera'] : [] }) });
    });
    edited = true;
    await writeFile(join(root, 'offline'), '');
    expo.phone.sync('app');
    await vi.waitFor(() => expect(String(failures[0])).toContain('Could not download expo-camera'));
    expect(expo.phone.status('app')).toBe('ready');
    expect(expo.phone.restartRequired('app')).toBe(false);
    await rm(join(root, 'offline'));
    expo.phone.sync('app');
    await vi.waitFor(() => expect(expo.phone.restartRequired('app')).toBe(true));
    expect(updates.at(-1)).toMatchObject({ type: 'revision', restartRequired: true });
    expect(await packagesIn(await expo.sdkModules())).toContain('expo-camera');
    await expo.phone.stop('app');
  });

  it('reports a package outside the catalog as Metro does, without trying to fetch it', async () => {
    const message = 'The Android bundle did not compile: Unable to resolve "left-pad" from "src/App.tsx"';
    const { expo, opened } = phones(async () => { throw new Error(message); });
    await expo.installApproved(signal);
    await expect(start(expo, 'app', []).done).rejects.toThrow(message);
    expect(opened).toHaveLength(1);
  });

  it('that cannot fetch an add-on fails with its name, and the other apps still open', async () => {
    const { expo } = phones();
    await expo.installApproved(signal);
    await writeFile(join(root, 'offline'), '');
    await expect(start(expo, 'app', ['expo-audio']).done).rejects.toThrow('Could not download expo-audio');
    const other = start(expo, 'other', []);
    await other.shown();
    await other.stop();
  });
});

it('keeps the recorded copy when it names one that is gone', async () => {
  const expo = preview();
  await expo.installApproved(signal);
  await writeFile(join(work, 'sdk-2.0.0.current'), 'sdk-2.0.0-0123abcd');
  expect(await expo.sdkModules()).toBe(join(work, 'sdk-2.0.0/node_modules'));
  await writeFile(join(work, 'sdk-2.0.0.current'), '../../outside');
  expect(await expo.sdkModules()).toBe(join(work, 'sdk-2.0.0/node_modules'));
  expect(await readFile(join(work, 'sdk-2.0.0/.installed'), 'utf8')).toBe('2');
  expect(await copies()).toEqual(['sdk-2.0.0']);
});
