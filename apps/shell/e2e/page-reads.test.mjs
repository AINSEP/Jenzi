import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { actionFixture } from './action-fixture.mjs';

const preference = 'chat.multi_agent_preference';

test('opening the Dashboard reads each thing once, and a closed chat does not poll', { timeout: 120_000 }, async t => {
  const { page } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const first = await page('/');
  const tab = await first.context().newPage();
  let reads = [];
  tab.on('request', request => {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith('/api/') || pathname.includes('/telemetry/')) return;
    if (pathname !== '/api/tools/call') return reads.push(`${request.method()} ${pathname}`);
    const { tool, input } = request.postDataJSON();
    reads.push(`${tool} ${JSON.stringify(input)}`);
  });
  await tab.goto(new URL('/', first.url()).href);
  await tab.getByRole('heading', { level: 1, name: 'Dashboard', exact: true }).waitFor();
  await tab.waitForLoadState('networkidle');
  await sleep(1_000);
  assert.ok(reads.some(read => read.startsWith('apps.list')), 'the Dashboard reads were not recorded');
  assert.deepEqual(reads.filter((read, index) => reads.indexOf(read) !== index), [], 'read more than once');

  reads = [];
  await sleep(11_000);
  assert.deepEqual(reads.filter(read => read.startsWith(preference)), [], 'the closed chat kept polling');

  await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  reads = [];
  await sleep(11_000);
  assert.ok(reads.filter(read => read.startsWith(preference)).length >= 2, 'the open chat stopped following the preference');
});

test('opening a workspace reads the chat once', { timeout: 120_000 }, async t => {
  const { page, call } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const app = await call('apps.create', { name: 'Reads', platform: 'react' });
  const first = await page('/');
  const tab = await first.context().newPage();
  const reads = [];
  tab.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname === '/api/tools/call') reads.push(request.postDataJSON().tool);
    else if (pathname.startsWith('/api/ai-providers/')) reads.push(pathname);
  });
  const source = tab.waitForRequest(request => request.postData()?.includes('"workspace.read_source"'));
  await tab.goto(new URL('/workspace?app=' + app.slug, first.url()).href);
  await source;
  // The workspace holds an event stream open, so the network never goes idle.
  await sleep(4_000);
  for (const read of ['agent.inventory', 'chat.behavior.get', 'folders.probe', '/api/ai-providers/settings', '/api/ai-providers/credential']) {
    assert.equal(reads.filter(item => item === read).length, 1, `${read} reads: ${reads.join(', ')}`);
  }
});
