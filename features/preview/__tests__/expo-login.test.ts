import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, test } from 'vitest';
import { expoWhoami, hostExpoLogin } from '../src/server/expo-phone-lan.ts';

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

test.each([
  ['process.exit(3)', 'signed-in', 1],
  ['console.log("Not logged in"); process.exit(1)', 'expired', 0],
  ['console.log("name")', 'signed-in', 0],
])('the Expo sign-in check records only a check that did not finish: %s', async (script, verdict, recorded) => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-whoami-'));
  try {
    const cli = join(dir, 'cli.cjs');
    await writeFile(cli, script);
    const rows: { error: Error }[] = [];
    const reporter = { record: (input: unknown) => { rows.push(input as { error: Error }); return undefined as never; } };
    await expect(expoWhoami({ cli, home: dir, cwd: dir, signal: new AbortController().signal, reporter })).resolves.toBe(verdict);
    expect(rows).toHaveLength(recorded);
    if (recorded) expect(rows[0]!.error.cause).toMatchObject({ exitCode: 3 });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
