import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { checkResult } from '../server/app-code-checks.ts';
import { refreshPhoneOutputLock } from '../server/dependencies.ts';

it('says how the code checker exited when it could not finish', () => {
  const killed = { ok: false, code: null, stdout: '', stderr: '',
    error: Object.assign(new Error('Command failed'), { killed: false, signal: 'SIGKILL' as const }) };
  expect(checkResult(killed, 'r1').output).toContain('The checker was force-killed (SIGKILL).');
  const exited = { ok: false, code: 134, stdout: '', stderr: '', error: Object.assign(new Error('Command failed'), { signal: null }) };
  expect(checkResult(exited, 'r1').output).toMatch(/The checker exited .*134/);
});

it('says how npm exited when it quit without printing an error', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-npm-exit-'));
  await writeFile(join(dir, 'npm'), '#!/bin/sh\nexit 7\n');
  await chmod(join(dir, 'npm'), 0o755);
  vi.stubEnv('PATH', dir + delimiter + process.env.PATH);
  try {
    await expect(refreshPhoneOutputLock(dir, new AbortController().signal)).rejects.toThrow(/npm exited .*code 7/);
  } finally {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  }
});
