import { mkdir, mkdtemp, readdir, readFile, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import * as fs from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withFileLock } from '@jini-ai/platform/fs';
import { metroCacheLimits, openPhoneSession } from '../src/server/expo-storage.ts';
import { expoPreview, fakeNpm } from './expo-fake-npm.ts';

const version = '2.0.0';
let root: string, data: string, work: string, template: string;
let npm: Awaited<ReturnType<typeof fakeNpm>>;
const open: { close: () => Promise<void> }[] = [];
const preview = (...[options]: [Parameters<typeof expoPreview>[3]?]) => {
  const made = expoPreview(data, template, version, options);
  open.push(made);
  return made;
};
const expoFolder = async () => (await readdir(work)).sort();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'jenzi-expo-storage-'));
  data = join(root, 'data'); work = join(data, 'expo'); template = join(root, 'template');
  await mkdir(template);
  await writeFile(join(template, 'package.json'), JSON.stringify({ dependencies: { expo: version } }));
  await writeFile(join(template, 'package-lock.json'), '{}');
  npm = await fakeNpm(root, { registry: { expo: { files: ['ios/Core.xcframework/core', 'build/index.js'] },
    'expo-audio': { files: ['audio.aar', 'index.js'] }, 'expo-camera': { peerDependencies: { 'expo-peer': '*' } }, 'expo-peer': {}, typescript: {} },
  catalog: { 'expo-audio': '~1.0.0', 'expo-camera': '~1.0.0', 'expo-peer': '~1.0.0' } });
  vi.stubEnv('PATH', npm.bin);
});
afterEach(async () => {
  await rm(join(root, 'hold'), { force: true });
  await Promise.all(open.splice(0).map(made => made.close()));
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('leaves no npm cache behind after both installs, and gives each its own', async () => {
  const { expoDownload } = preview();
  await expoDownload.start('linked', 'app', () => {}).done;
  expect(await expoDownload.status('linked')).toEqual({ state: 'installed' });
  expect(await expoFolder()).toEqual(['linked-sdk-2.0.0', 'sdk-2.0.0']);
  expect(await readdir(join(work, 'sdk-2.0.0'))).not.toContain('.npm-cache');
  expect(await readdir(join(work, 'linked-sdk-2.0.0'))).not.toContain('.npm-cache');
  expect(new Set((await npm.calls()).map(call => call.cache)).size).toBe(2);
});

it.each(['expo', 'linked'] as const)('leaves no npm cache behind when the %s install fails', async kind => {
  await writeFile(join(root, 'offline'), '');
  const { expoDownload } = preview();
  const download = expoDownload.start(kind, 'app', () => {});
  await download.done;
  expect(download.error).toContain('ENOTFOUND');
  expect(download.error).not.toContain('_logs');
  expect(await expoFolder()).toEqual([]);
});

it.each(['expo', 'linked'] as const)('the %s install is complete without its native libraries', async kind => {
  const { expoDownload } = preview();
  await expoDownload.start(kind, 'app', () => {}).done;
  expect(await expoDownload.status(kind)).toEqual({ state: 'installed' });
  const expo = join(work, kind === 'linked' ? 'linked-sdk-2.0.0' : 'sdk-2.0.0', 'node_modules/expo');
  expect((await readdir(expo)).sort()).toEqual(['bin', 'build', 'bundledNativeModules.json', 'ios', 'package.json']);
  expect(await readdir(join(expo, 'ios'))).toEqual([]);
});

it('removes the shared npm cache of an earlier version, but not while an install runs', async () => {
  const old = join(work, 'npm-cache');
  await mkdir(join(old, '_cacache'), { recursive: true });
  const { tidy } = preview();
  await withFileLock({ lockPath: join(work, 'linked-sdk-1.0.0.lock'), run: () => tidy.run() });
  expect(await expoFolder()).toContain('npm-cache');
  await tidy.run();
  expect(await expoFolder()).toEqual([]);
});

it('never follows an npm-cache link out of the Expo folder', async () => {
  const outside = join(root, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'keep'), '');
  await mkdir(work, { recursive: true });
  await symlink(outside, join(work, 'npm-cache'), 'dir');
  await preview().tidy.run();
  expect(await readdir(outside)).toEqual(['keep']);
});

describe('phone sessions', () => {
  const sessions = async () => (await readdir(join(work, 'phone'))).sort();
  const longAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);

  it('removes sessions whose Jenzi is gone and keeps the running one', async () => {
    await mkdir(work, { recursive: true });
    const running = await openPhoneSession(work);
    await running.uses([join(work, 'sdk-2.0.0')]);
    const phone = join(work, 'phone');
    // A killed Jenzi leaves its folder, its marker and a lock that names a process that no longer runs.
    const dead = 'session-00000000-0000-4000-8000-000000000000';
    await mkdir(join(phone, dead, 'node_modules'), { recursive: true });
    await writeFile(join(phone, dead + '.owner'), '{}');
    await writeFile(join(phone, dead + '.uses'), '["sdk-1.0.0"]');
    await writeFile(join(phone, dead + '.lock'), JSON.stringify({ pid: 2 ** 22 + 1, hostname: hostname(), token: 'x', acquiredAt: new Date().toISOString() }));
    // Earlier versions named no owner.
    await mkdir(join(phone, 'session-Ab12Cd'));
    await utimes(join(phone, 'session-Ab12Cd'), longAgo, longAgo);
    await mkdir(join(phone, 'session-Zz99Yy'));
    await preview().tidy.run();
    const name = basename(running.root);
    expect(await sessions()).toEqual([name, name + '.lock', name + '.owner', name + '.uses', 'session-Zz99Yy'].sort());
    await running.close();
    expect(await sessions()).toEqual(['session-Zz99Yy']);
  });
});

describe('the Metro cache', () => {
  const cache = async (app: string, daysAgo: number, bytes: number) => {
    const dir = join(work, 'metro-cache', app.repeat(64), 'f'.repeat(64));
    await mkdir(join(dir, 'a1'), { recursive: true });
    await writeFile(join(dir, 'a1', 'entry'), '');
    await truncate(join(dir, 'a1', 'entry'), bytes);
    const time = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    await utimes(join(dir, 'a1'), time, time);
    await utimes(dir, time, time);
    return dir;
  };
  const left = async () => {
    const root = join(work, 'metro-cache');
    const apps = await Promise.all((await readdir(root)).map(async app => (await readdir(join(root, app))).length ? [app[0]] : []));
    return apps.flat().sort();
  };

  it('drops old caches, then the oldest until the rest fits, but never an open app’s', async () => {
    const third = metroCacheLimits.maxBytes * 0.4;
    await cache('a', 30, 10);
    const open = await cache('b', 40, third);
    await cache('c', 5, third);
    await cache('d', 1, third);
    const running = await openPhoneSession(work);
    await running.uses([open]);
    await preview().tidy.run();
    expect(await left()).toEqual(['b', 'd']);
    await running.close();
    await preview().tidy.run();
    expect(await left()).toEqual(['d']);
  });
});

/** An Expo copy as Jenzi left it before 2027-01: every package it was asked for, native libraries and an empty marker. */
async function oldCopy(name: string, packages: readonly string[]) {
  const dir = join(work, name);
  for (const pkg of packages) {
    await mkdir(join(dir, 'node_modules', pkg, 'ios/Old.xcframework'), { recursive: true });
    await writeFile(join(dir, 'node_modules', pkg, 'ios/Old.xcframework/lib'), '');
    await writeFile(join(dir, 'node_modules', pkg, 'package.json'), JSON.stringify({ name: pkg, version: '1.0.0',
      ...pkg === 'expo-camera' && { peerDependencies: { 'expo-peer': '*' } } }));
  }
  await mkdir(join(dir, 'node_modules/expo/bin'), { recursive: true });
  await writeFile(join(dir, 'node_modules/expo/bin/cli'), 'expo');
  await writeFile(join(dir, 'node_modules/expo/bundledNativeModules.json'), JSON.stringify({ 'expo-audio': '~1.0.0', 'expo-camera': '~1.0.0', 'expo-peer': '~1.0.0' }));
  await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: Object.fromEntries(packages.map(pkg => [pkg, '~1.0.0'])) }));
  await writeFile(join(dir, '.installed'), '');
}
const packagesIn = async (modules: string) => (await readdir(modules)).filter(name => !name.startsWith('.')).sort();
/** Starts the cleanup as the shell does, without its wait. */
const tidyWith = async (made: ReturnType<typeof preview>, used: string[]) => {
  made.tidy.start(async () => used);
  await made.tidy.run();
};

describe('a folder from an earlier Jenzi', () => {
  const catalog = ['expo', 'expo-audio', 'expo-camera', 'expo-peer'];

  it('shrinks by itself without internet and keeps the packages its apps use', async () => {
    await oldCopy('sdk-2.0.0', catalog);
    await writeFile(join(root, 'offline'), '');
    const made = preview();
    await tidyWith(made, ['expo-camera']);
    const modules = await made.sdkModules();
    expect(await packagesIn(modules)).toEqual(['expo', 'expo-camera', 'expo-peer']);
    expect(await readdir(join(modules, 'expo-camera/ios'))).toEqual([]);
    expect(await made.installed()).toBe(true);
    expect((await expoFolder()).filter(name => name.startsWith('sdk-'))).toHaveLength(2);
    const calls = (await npm.calls()).length;
    await made.tidy.run();
    expect((await npm.calls()).length).toBe(calls);
  });

  it('only loses its native libraries when its apps use everything', async () => {
    await oldCopy('sdk-2.0.0', catalog);
    const made = preview();
    await tidyWith(made, ['expo-camera', 'expo-audio']);
    expect(await expoFolder()).toEqual(['sdk-2.0.0']);
    expect(await packagesIn(await made.sdkModules())).toEqual(catalog);
    expect(await readdir(join(work, 'sdk-2.0.0/node_modules/expo/ios'))).toEqual([]);
    expect(await npm.calls()).toEqual([]);
  });

  it('stays whole when Jenzi quits half way, and shrinks on the next start', async () => {
    await oldCopy('sdk-2.0.0', catalog);
    await writeFile(join(root, 'hold'), '');
    const quitting = preview();
    const pass = tidyWith(quitting, []);
    await vi.waitFor(async () => expect(await npm.calls()).toHaveLength(1));
    await quitting.close();
    await pass;
    expect(await packagesIn(join(work, 'sdk-2.0.0/node_modules'))).toEqual(catalog);
    expect(await readFile(join(work, 'sdk-2.0.0/.installed'), 'utf8')).toBe('');
    await rm(join(root, 'hold'));
    // A killed Jenzi cannot remove its staging folder.
    await mkdir(join(work, 'sdk-2.0.0.next/node_modules/expo'), { recursive: true });
    const made = preview();
    await tidyWith(made, []);
    expect(await packagesIn(await made.sdkModules())).toEqual(['expo']);
    expect(await expoFolder()).not.toContain('sdk-2.0.0.next');
  });

  it('keeps the copy an open preview uses until that preview closes', async () => {
    await oldCopy('sdk-2.0.0', catalog);
    await oldCopy('linked-sdk-2.0.0', ['expo', 'typescript']);
    // npm ci also installed the starter's dev tools.
    await writeFile(join(work, 'linked-sdk-2.0.0/package.json'), JSON.stringify({ dependencies: { expo: version }, devDependencies: { typescript: '*' } }));
    const running = await openPhoneSession(work);
    await running.uses([join(work, 'sdk-2.0.0/node_modules'), join(work, 'linked-sdk-2.0.0/node_modules')]);
    const made = preview();
    await tidyWith(made, []);
    expect(await packagesIn(join(work, 'sdk-2.0.0/node_modules'))).toEqual(catalog);
    expect(await packagesIn(join(work, 'linked-sdk-2.0.0/node_modules'))).toEqual(['expo', 'typescript']);
    await running.close();
    await made.tidy.run();
    expect(await expoFolder()).not.toContain('sdk-2.0.0');
    expect(await packagesIn(join(work, 'linked-sdk-2.0.0/node_modules'))).toEqual(['expo']);
    expect(await made.expoDownload.status('linked')).toEqual({ state: 'installed' });
  });

  it('never changes an SDK folder that is a link to somewhere else', async () => {
    await oldCopy('sdk-9.9.9', catalog);
    await mkdir(join(root, 'outside'));
    await fs.rename(join(work, 'sdk-9.9.9'), join(root, 'outside/sdk'));
    await symlink(join(root, 'outside/sdk'), join(work, 'sdk-2.0.0'), 'dir');
    await symlink(join(root, 'outside/sdk'), join(work, 'sdk-1.0.0'), 'dir');
    const made = preview();
    await tidyWith(made, []);
    expect(await packagesIn(join(root, 'outside/sdk/node_modules'))).toEqual(catalog);
    expect(await readdir(join(root, 'outside/sdk/node_modules/expo/ios'))).toEqual(['Old.xcframework']);
  });
});

describe('an Expo upgrade', () => {
  const old = ['linked-sdk-1.0.0', 'sdk-1.0.0', 'sdk-1.0.0-0123abcd', 'sdk-1.0.0.current', 'sdk-1.0.0.next', 'sdk-1.0.0.previous-Ab12Cd'];
  beforeEach(async () => {
    for (const name of old) if (!name.endsWith('.current')) await oldCopy(name, ['expo']);
    await writeFile(join(work, 'sdk-1.0.0.current'), 'sdk-1.0.0-0123abcd');
    await oldCopy('sdk-3.0.0', ['expo']);
  });

  it('removes the earlier versions after the new one works, never before, and never a later one', async () => {
    const made = preview();
    await tidyWith(made, []);
    expect(await expoFolder()).toEqual([...old, 'sdk-3.0.0'].sort());
    await writeFile(join(root, 'offline'), '');
    await made.expoDownload.start('expo', 'app', () => {}).done;
    await made.tidy.run();
    expect(await expoFolder()).toEqual(expect.arrayContaining(old));
    await rm(join(root, 'offline'));
    await made.expoDownload.start('expo', 'app', () => {}).done;
    await vi.waitFor(async () => expect(await expoFolder()).toEqual(['evicted', 'sdk-2.0.0', 'sdk-3.0.0']));
    await made.tidy.run();
    expect(await readdir(join(work, 'evicted'))).toEqual([]);
  });

  it('keeps an earlier version that a preview of another Jenzi has open', async () => {
    const running = await openPhoneSession(work);
    await running.uses([join(work, 'sdk-1.0.0-0123abcd/node_modules')]);
    // A Jenzi from before 2027-01 leaves only its link to the SDK.
    await mkdir(join(work, 'phone/session-Ab12Cd'));
    await symlink(join(work, 'sdk-1.0.0/node_modules'), join(work, 'phone/session-Ab12Cd/node_modules'), 'dir');
    const made = preview();
    await made.installApproved(new AbortController().signal);
    await made.tidy.run();
    expect((await expoFolder()).filter(name => name.includes('sdk-'))).toEqual(['sdk-1.0.0', 'sdk-1.0.0-0123abcd', 'sdk-2.0.0', 'sdk-3.0.0']);
    await running.close();
    await rm(join(work, 'phone/session-Ab12Cd'), { recursive: true });
    await made.tidy.run();
    expect((await expoFolder()).filter(name => name.includes('sdk-'))).toEqual(['sdk-2.0.0', 'sdk-3.0.0']);
  });
});
