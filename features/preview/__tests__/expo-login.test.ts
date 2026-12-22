import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { hostExpoLogin } from '../src/server/expo-phone-lan.ts';

it('records an unreadable Expo sign-in without quoting the file', async () => {
  const home = await mkdtemp(join(tmpdir(), 'jenzi-login-'));
  try {
    await mkdir(join(home, '.expo'));
    await writeFile(join(home, '.expo', 'state.json'), 'not-json-private');
    const records: { error: Error }[] = [];
    const reporter = { record: (input: { error: unknown }) => { records.push(input as { error: Error }); } };
    expect(hostExpoLogin(home, reporter as Parameters<typeof hostExpoLogin>[1])).toBeUndefined();
    expect(records.map(({ error }) => error.message)).toEqual(['The saved Expo sign-in could not be read.']);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
