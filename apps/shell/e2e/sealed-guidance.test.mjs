import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { profileGuidance, unsealDirs } from './sealed-guidance.mjs';

const mode = async path => (await stat(path)).mode & 0o777;

test('unsealDirs makes a sealed guidance store deletable and leaves linked and outside trees alone', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-sealed-guidance-'));
  const outside = await mkdtemp(join(tmpdir(), 'jenzi-sealed-outside-'));
  t.after(async () => {
    await chmod(outside, 0o700).catch(() => {});
    await rm(scratch, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });
  // Shape of a Jini-sealed install: read-only package dirs holding files.
  const store = profileGuidance({ profile: scratch });
  const pkg = join(store, 'ws', 'jenzi-guidance', 'react', 'package', 'sha256', 'abc');
  await mkdir(pkg, { recursive: true });
  await writeFile(join(pkg, 'LICENSE'), 'MIT');
  await symlink(outside, join(pkg, 'linked'), 'dir');
  for (const dir of [pkg, join(pkg, '..'), join(pkg, '../..'), store]) await chmod(dir, 0o555);
  await chmod(outside, 0o555);

  await unsealDirs({ root: store });

  assert.equal(await mode(pkg), 0o700, 'a sealed package dir stayed read-only');
  assert.equal(await mode(outside), 0o555, 'unsealDirs followed a link out of the profile');
  await rm(scratch, { recursive: true });
});

test('unsealDirs does nothing when the profile never installed guidance', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-sealed-missing-'));
  try {
    await unsealDirs({ root: profileGuidance({ profile: scratch }) });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
