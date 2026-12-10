import assert from 'node:assert/strict';
import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { startShell } from '../server/start.mjs';

const tempDirs = async dir => (await readdir(dir).catch(() => [])).filter(name => name.includes('_temp_'));

/** Jini installs the default guidance plugins into the profile's agent/guidance store and seals
 * those directories read-only on purpose, so unlinking their files fails with EACCES. Unseal only
 * directories under this test's own profile store; files and the Vite cache are left as they are. */
async function unsealGuidance(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  await chmod(dir, 0o700).catch(error => { if (error.code !== 'ENOENT') throw error; });
  for (const entry of entries) if (entry.isDirectory()) await unsealGuidance(join(dir, entry.name));
}

test('closing the shell during the first dependency scan leaves no optimizer writes in the profile', { timeout: 180_000 }, async t => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-close-vite-'));
  const prior = process.env.JENZI_SHELL_DATA_DIR;
  delete process.env.JENZI_SHELL_DATA_DIR;
  let shell;
  t.after(async () => {
    if (prior === undefined) delete process.env.JENZI_SHELL_DATA_DIR; else process.env.JENZI_SHELL_DATA_DIR = prior;
    await shell?.close().catch(() => {});
    await unsealGuidance(join(data, 'agent', 'guidance'));
    await rm(data, { recursive: true, force: true, maxRetries: 5 });
  });
  // A fresh profile has no Vite cache, so listen() starts the dependency scan and close() lands mid-scan.
  shell = await startShell({ defaultDataDir: data, port: 5411 });
  await shell.close();
  shell = undefined;
  const cache = join(data, '.vite');
  assert.deepEqual(await tempDirs(cache), [], 'close() resolved while Vite was still writing a dependency bundle into the profile');
  // Anything still running after close() would write within seconds; nothing may appear later either.
  await sleep(3_000);
  assert.deepEqual(await tempDirs(cache), [], 'Vite wrote into the profile after close() resolved');
  // The caller owns the profile once close() resolves: a plain delete, with no retries, must succeed.
  // The sealed guidance store is read-only by design, not a Vite write, so unseal it first.
  await unsealGuidance(join(data, 'agent', 'guidance'));
  await rm(data, { recursive: true });
});
