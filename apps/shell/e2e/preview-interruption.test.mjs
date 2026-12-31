import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startShell } from '../server/start.mjs';
import { expoDependencies } from '../server/starter.ts';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { unsealDirs } from './sealed-guidance.mjs';
import { shellTools } from './shell-tools.mjs';

test('closing during phone startup answers the caller and restarting reuses the profile', { timeout: 100_000 }, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'phone-interrupted-'));
  const start = () => startShell({ defaultDataDir: dataDir, agyConfigHome: dataDir });
  let shell = await start();
  t.after(async () => {
    await shell?.close();
    await unsealDirs({ root: dataDir });
    await rm(dataDir, { recursive: true, force: true });
  });
  const { call, request } = shellTools(shell);
  const { id } = await call('apps.create', { name: 'Pocket notes', platform: 'expo', phoneStarter: true });
  const directory = join(dataDir, 'expo', 'sdk-' + expoDependencies.expo);
  const marker = join(dataDir, 'running');
  await fakeExpoInstall(directory, { cli: `require('node:fs').writeFileSync(${JSON.stringify(marker)}, String(process.pid));
    setInterval(() => {}, 1000);` });
  const pending = request('workspace.phone_preview', { id }, 'application/x-ndjson', AbortSignal.timeout(40_000))
    .then(async response => ({ status: response.status, body: await response.text() }), error => ({ error: error.name }));
  let pid;
  for (const until = Date.now() + 25_000; !pid && Date.now() < until;) {
    pid = Number(await readFile(marker, 'utf8').catch(() => ''));
    if (!pid) await delay(50);
  }
  assert.ok(pid);
  await shell.close();
  shell = undefined;
  const reply = await pending;
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  await fakeExpoInstall(directory, { cli: 'void import(' + JSON.stringify(new URL('./fixtures/phone-metro.mjs', import.meta.url).href) + ');' });
  shell = await start();
  const retry = await shellTools(shell).request('workspace.phone_preview', { id });
  const reader = retry.body.getReader();
  const frame = new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  assert.match(frame, /exp:\/\//);
  assert.equal(reply.status, 503, JSON.stringify(reply));
  assert.match(reply.body, /restart|try again/i);
  const text = await readFile(join(dataDir, 'observability', 'incidents.jsonl'), 'utf8');
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].errorId, JSON.parse(reply.body).errorId);
  assert.match(rows[0].message, /shutdown/);
  assert.match(rows[0].traceId, /^[a-f0-9]{32}$/);
});
