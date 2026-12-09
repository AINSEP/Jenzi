import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('the installed shell and its integrated features typecheck together', () => {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  const result = spawnSync('pnpm', ['exec', 'tsc', '--noEmit'], { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
