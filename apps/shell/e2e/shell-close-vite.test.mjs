import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { startShell } from '../server/start.mjs';
import { profileGuidance, unsealDirs } from './sealed-guidance.mjs';

const tempDirs = async dir => (await readdir(dir).catch(() => [])).filter(name => name.includes('_temp_'));

// A shell on an empty profile, which builds the dependency bundle from nothing.
async function freshShell(t) {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-close-vite-'));
  const prior = process.env.JENZI_SHELL_DATA_DIR;
  delete process.env.JENZI_SHELL_DATA_DIR;
  let shell;
  t.after(async () => {
    if (prior === undefined) delete process.env.JENZI_SHELL_DATA_DIR; else process.env.JENZI_SHELL_DATA_DIR = prior;
    await shell?.close().catch(() => {});
    await unsealDirs({ root: profileGuidance({ profile: data }) });
    await rm(data, { recursive: true, force: true, maxRetries: 5 });
  });
  // A fresh profile has no Vite cache, so listen() starts the dependency scan and close() lands mid-scan.
  shell = await startShell({ defaultDataDir: data, port: 5411 });
  return { data, url: shell.url, headers: () => shell.sessionHeaders(),
    close: async () => { await shell.close(); shell = undefined; } };
}

test('closing the shell during the first dependency scan leaves no optimizer writes in the profile', { timeout: 180_000 }, async t => {
  const { data, close } = await freshShell(t);
  await close();
  const cache = join(data, '.vite');
  assert.deepEqual(await tempDirs(cache), [], 'close() resolved while Vite was still writing a dependency bundle into the profile');
  // Anything still running after close() would write within seconds; nothing may appear later either.
  await sleep(3_000);
  assert.deepEqual(await tempDirs(cache), [], 'Vite wrote into the profile after close() resolved');
  // The caller owns the profile once close() resolves: a plain delete, with no retries, must succeed.
  // The sealed guidance store is read-only by design, not a Vite write, so unseal it first.
  await unsealDirs({ root: profileGuidance({ profile: data }) });
  await rm(data, { recursive: true });
});

test('the dependency bundle is built without source maps', { timeout: 180_000 }, async t => {
  const { data } = await freshShell(t);
  const deps = join(data, '.vite', 'deps');
  // Vite writes the metadata when the bundle is complete.
  while (!(await readdir(deps).catch(() => [])).includes('_metadata.json')) await sleep(500, undefined, { signal: t.signal });
  assert.deepEqual((await readdir(deps)).filter(name => name.endsWith('.map')), []);
});

test('the dependency bundle is served without a generated source map', { timeout: 180_000 }, async t => {
  const { data, url, headers } = await freshShell(t);
  const deps = join(data, '.vite', 'deps');
  while (!(await readdir(deps).catch(() => [])).includes('_metadata.json')) await sleep(500, undefined, { signal: t.signal });
  const [name] = (await readdir(deps)).filter(file => file.startsWith('react') && file.endsWith('.js'));
  const response = await fetch(`${url}/@fs${deps}/${name}`, { headers: headers() });
  assert.equal(response.status, 200);
  // Vite appends an inline map, with the whole source inside it, to a file that has none.
  const served = await response.text();
  const maps = served.match(/sourceMappingURL=data:[^\s]+/g) ?? [];
  assert.deepEqual(maps.map(map => JSON.parse(Buffer.from(map.split('base64,')[1], 'base64')).mappings), ['']);
});
