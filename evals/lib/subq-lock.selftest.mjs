import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyCanonicalLease } from './subq-lock.mjs';

test('SubQ lease location policy', async t => {
  const root = await mkdtemp(join(tmpdir(), 'jenzi-lease-location-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const now = Date.now();
  const expectedApp = 'jenzi-eval:fixture';
  const ppid = process.pid;
  const canonicalDir = join(root, 'coordinator', '.subq-lock');
  const otherDir = join(root, 'other', '.subq-lock');
  for (const dir of [canonicalDir, otherDir]) {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'info'), ppid + ' ' + expectedApp + ' ' + Math.floor(now / 1000) + '\n');
  }
  const alias = join(root, 'alias');
  await symlink(canonicalDir, alias, 'dir');

  const verify = (dir, configuredDir) => verifyCanonicalLease({
    env: { SUBQ_LOCK_DIR: dir }, canonicalDir: configuredDir, ppid, now, expectedApp,
  });

  await t.test('canonical directory', async () => {
    assert.equal(verify(canonicalDir, canonicalDir).lockDir, await realpath(canonicalDir));
  });
  await t.test('directory alias', async () => {
    assert.equal(verify(alias, canonicalDir).lockDir, await realpath(canonicalDir));
  });
  await t.test('directory mismatch', () => {
    assert.throws(() => verify(otherDir, canonicalDir), {
      code: 'SUBQ_LEASE_LOCATION',
      message: /SUBQ_LOCK_DIR does not match JENZI_SUBQ_LEASE_DIR/,
    });
  });
  await t.test('missing coordinator configuration', () => {
    assert.throws(() => verify(canonicalDir), {
      code: 'SUBQ_LEASE_LOCATION',
      message: /JENZI_SUBQ_LEASE_DIR must be set/,
    });
  });
});
