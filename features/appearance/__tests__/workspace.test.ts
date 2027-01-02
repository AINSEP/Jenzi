import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createAppearance } from '../src/server/appearance';

test('reopening keeps the explicit appearance after a refused edit and a late legacy migration', async ({ onTestFinished }) => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const signal = new AbortController().signal;
  const look = createAppearance(dir);
  await look.migrateMode({ mode: 'light' }, signal);
  expect(await look.get()).toMatchObject({ mode: 'light' });
  await look.set({ mode: 'dark', font: 'geist', accent: '#A1B2C3' }, signal);
  await look.set({ font: 'geist' }, signal);
  await expect(look.set({ mode: 'light', font: 'missing' }, signal)).rejects.toThrow(/Font/);
  await look.migrateMode({ mode: 'light' }, signal);
  expect(await createAppearance(dir).get()).toMatchObject({ mode: 'dark', font: 'geist', accent: '#a1b2c3' });
});
