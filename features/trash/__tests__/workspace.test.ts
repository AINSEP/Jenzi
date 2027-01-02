import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { createTrash } from '../src/server/index';

test('restore preserves both copies when an app has been recreated under its old name', async ({ onTestFinished }) => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const signal = new AbortController().signal;
  const id = 'notes';
  const live = join(dir, id);
  const clearProjectSecrets = vi.fn();
  const reopen = () => createTrash(dir, {
    checkout: process.cwd(), isId: (value): value is string => typeof value === 'string',
    kindLabel: () => 'Web', listApps: async () => [], readApp: async () => ({ name: 'Notes', platform: 'react' }),
    withAppRemoval: (_, apply) => apply(), listDesignTrash: async () => [], clearProjectSecrets,
  });
  await mkdir(live);
  await writeFile(join(live, 'draft'), 'original');
  await reopen().moveApp(id, 'owner', signal);
  const trash = reopen();
  const { items } = await trash.list(undefined, signal);
  expect(items).toMatchObject([{ entityId: id, title: 'Notes', entityType: 'App', actorPrincipalId: 'owner', actorUsername: 'Owner' }]);
  await mkdir(live);
  await writeFile(join(live, 'draft'), 'replacement');
  expect(await trash.restore(items, signal)).toMatchObject({ restored: 0, results: [{ outcome: 'version-changed' }] });
  expect(await readFile(join(live, 'draft'), 'utf8')).toBe('replacement');
  expect((await trash.list(undefined, signal)).items).toEqual(items);
  await rename(live, join(dir, 'new-notes'));
  expect(await trash.restore(items, signal)).toMatchObject({ restored: 1 });
  expect(await readFile(join(live, 'draft'), 'utf8')).toBe('original');
  expect((await trash.list(undefined, signal)).items).toEqual([]);
  expect(clearProjectSecrets).not.toHaveBeenCalled();
});
