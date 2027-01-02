import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withFileLock } from '@jini-ai/platform/fs';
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
  npm = await fakeNpm(root, { registry: { expo: {}, 'expo-audio': {} }, catalog: { 'expo-audio': '~1.0.0' } });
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
