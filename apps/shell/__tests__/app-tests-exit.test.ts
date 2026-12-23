import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { runAppTests } from '../server/run-app-tests.ts';

it('names the exit code of a failed test run', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jenzi-exit-'));
  try {
    const script = 'exit 3';
    const files = { 'package.json': JSON.stringify({ scripts: { test: script } }) };
    const outcome = await runAppTests({ runner: { script }, tests: [], files, signal: new AbortController().signal, root });
    expect(outcome.message).toContain('exit code 3');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
