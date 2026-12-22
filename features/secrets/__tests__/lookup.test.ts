import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createSecrets } from '../src/server/index.ts';

const dirs: string[] = [];
const first = randomUUID(), second = randomUUID(), gone = randomUUID();
const signal = new AbortController().signal;
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
async function vault() {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-lookup-'));
  dirs.push(dir);
  return createSecrets(dir, { listProjectIds: async () => [first, second],
    isId: (value): value is string => typeof value === 'string' && /^[\da-f-]{36}$/.test(value) });
}

it('gives Pages a Pages token, the app’s own or the all-apps one, before any GitHub token', async () => {
  const secrets = await vault();
  const pages = (appId: string) => secrets.openForTool({ appId, name: 'GITHUB_PAGES_TOKEN' });
  await secrets.save({ name: 'GITHUB_TOKEN', value: 'wide-github' }, signal);
  await secrets.save({ name: 'GITHUB_TOKEN', appId: first, value: 'own-github' }, signal);
  expect(await pages(first)).toBe('own-github');
  expect(await pages(second)).toBe('wide-github');
  // The app's GitHub token may be for its private source only.
  await secrets.save({ name: 'GITHUB_PAGES_TOKEN', value: 'wide-pages' }, signal);
  expect(await pages(first)).toBe('wide-pages');
  expect(await pages(second)).toBe('wide-pages');
  await secrets.save({ name: 'GITHUB_PAGES_TOKEN', appId: first, value: 'own-pages' }, signal);
  expect(await pages(first)).toBe('own-pages');
});

it('refuses an app that no longer exists and never saves for all apps instead', async () => {
  const secrets = await vault();
  for (const appId of [gone, '', null]) {
    await expect(secrets.save({ name: 'EXPO_TOKEN', appId, value: 'mine' }, signal)).rejects.toThrow();
  }
  expect(await secrets.list()).toEqual([]);
});

it('marks the token a Cloudflare connection uses', async () => {
  const secrets = await vault();
  const used = await secrets.save({ name: 'CLOUDFLARE_API_TOKEN', value: 'wide' }, signal);
  const unused = await secrets.save({ name: 'EXPO_TOKEN', value: 'expo' }, signal);
  await secrets.saveCloudflare(first, used.id, { accountId: 'account', project: 'site', revision: 0 }, signal);
  expect(await secrets.list()).toEqual([{ ...used, cloudflare: true }, unused]);
});
