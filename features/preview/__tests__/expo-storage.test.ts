import { mkdir, mkdtemp, readdir, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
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
  npm = await fakeNpm(root, { registry: { expo: { files: ['ios/Core.xcframework/core', 'build/index.js'] }, 'expo-audio': {} }, catalog: { 'expo-audio': '~1.0.0' } });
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
