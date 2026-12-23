import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createSecrets } from '../src/server/index.ts';

const dirs: string[] = [];
const first = randomUUID(), second = randomUUID();
const signal = new AbortController().signal;
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

it('moves an app token to all apps in one step and replaces an existing one only when told to', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-share-'));
  dirs.push(dir);
  const secrets = createSecrets(dir, { listProjectIds: async () => [first, second],
    isId: (value): value is string => typeof value === 'string' && /^[\da-f-]{36}$/.test(value) });
  const app = await secrets.save({ name: 'EXPO_TOKEN', appId: first, value: 'mine-value',
    fields: [{ name: 'region', value: 'region-value' }] }, signal);
  const wide = await secrets.save({ name: 'EXPO_TOKEN', value: 'wide-value' }, signal);

  await expect(secrets.save({ id: app.id, useForAllApps: true }, signal)).rejects.toThrow('already saved for all apps');
  expect(await secrets.openForTool({ name: 'EXPO_TOKEN', appId: first })).toBe('mine-value');
  expect(await secrets.openForTool({ name: 'EXPO_TOKEN', appId: second })).toBe('wide-value');

  const moved = await secrets.save({ id: app.id, useForAllApps: true, replaceId: wide.id }, signal);
  // Same ID: a connection that points at this token keeps working.
  expect(moved).toEqual({ id: app.id, name: 'EXPO_TOKEN', appId: undefined });
  expect(await secrets.openForTool({ name: 'EXPO_TOKEN', appId: second })).toBe('mine-value');
  expect(await secrets.openForTool({ name: 'EXPO_TOKEN', appId: second, field: 'region' })).toBe('region-value');
  expect(await secrets.list()).toEqual([moved]);
  expect(JSON.stringify([moved, await readFile(join(dir, 'secrets.json'), 'utf8')])).not.toMatch(/mine-value|wide-value|region-value/);
});
