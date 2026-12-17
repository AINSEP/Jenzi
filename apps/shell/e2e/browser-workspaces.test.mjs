import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { assertBrowserRequest, browserTab } from './browser-tab.mjs';

const timeout = { timeout: 100_000 };
const scope = { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, selectFixtureModel: true };
const workspace = id => '/workspace?app=' + id + '&tab=code';
const accepted = page => page.waitForResponse(response => response.url().endsWith('/api/tools/call')
  && response.request().method() === 'POST' && response.request().postDataJSON()?.tool === 'agent.reply.start',
{ timeout: 12_000 });

async function workspaces(fx, count) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    const { id } = await fx.call('apps.create', { name: 'Workspace ' + (i + 1), platform: 'react' });
    const tab = rows.length ? await fx.sibling(rows[0].tab, workspace(id)) : await browserTab(fx, workspace(id));
    await tab.getByRole('region', { name: 'Workbench' }).waitFor();
    const dock = tab.getByRole('complementary', { name: 'Assistant' });
    if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    await dock.getByPlaceholder('Message Jenzi…').waitFor();
    rows.push({ id, tab });
  }
  return rows;
}

test('simultaneous browser apps.open effects land only in the calling tabs and leave the launcher window alone', timeout, async t => {
  const fx = await actionFixture(t, scope);
  const owner = await fx.page('/agent-chat');
  const original = owner.url();
  const navigations = [];
  owner.on('framenavigated', frame => { if (frame === owner.mainFrame()) navigations.push(frame.url()); });
  const rows = await workspaces(fx, 2);
  const gate = 'release-landings';
  const starts = Promise.all(rows.map(({ tab }) => accepted(tab)));
  const turns = Promise.all(rows.map(({ tab, id }, index) => {
    const destination = index === 0 ? 'Preview' : 'Diff';
    return fx.send(tab, [{ toolId: 'apps.open', input: { appId: id, tab: destination }, waitForFixture: gate }],
      'Open ' + destination + ' for this app in my tab.');
  }));
  void turns.catch(() => {});
  let responses;
  try {
    responses = await starts;
    assert.deepEqual(responses.map(row => row.status()), [202, 202]);
    const inputs = responses.map(row => row.request().postDataJSON().input);
    assert.deepEqual(inputs.map(input => input.id), rows.map(row => row.id));
    assert.ok(inputs.every(input => input.windowId));
    assert.notEqual(inputs[0].windowId, inputs[1].windowId);
    await Promise.all(responses.map(row => assertBrowserRequest(row.request())));
  } finally { await writeFile(join(fx.scratch, gate), ''); }
  const completed = await turns;
  for (const [index, { tab, id }] of rows.entries()) {
    const expected = '/workspace?app=' + id + '&tab=' + (index === 0 ? 'preview' : 'diff');
    const { results, events } = completed[index];
    assert.equal(toolOutput(results[0], 'apps.open').route, expected);
    const routes = events.filter(event => event.kind === 'window' && event.data.type === 'navigate');
    assert.deepEqual(routes.map(event => event.data.route), [expected]);
    await tab.waitForURL(fx.url + expected, { timeout: 8000 });
  }
  assert.equal(owner.url(), original);
  assert.deepEqual(navigations, []);
});

// Count accepted server requests independently of Playwright's request events,
// which also fire for requests still queued in the browser's connection pool.
function trackStreams(t, origin) {
  const active = new Map();
  const started = channel('http.server.request.start');
  function observe({ request, response }) {
    if (request.headers.host !== new URL(origin).host) return;
    const path = request.url.split('?')[0];
    const kind = path === '/api/preview/changes' ? 'preview'
      : path.startsWith('/api/terminals/') && path.endsWith('/stream') ? 'terminal' : undefined;
    if (!kind) return;
    active.set(response, kind);
    response.once('close', () => active.delete(response));
  }
  started.subscribe(observe);
  t.after(() => started.unsubscribe(observe));
  return () => t.diagnostic(JSON.stringify({ activeHttpStreams: [...active.values()] }));
}

test('four workspace tabs with two terminals keep settings and two simultaneous chat sends responsive', timeout, async t => {
  const fx = await actionFixture(t, scope);
  const report = trackStreams(t, fx.url);
  const rows = await workspaces(fx, 4);
  try {
    for (const { tab } of rows.slice(0, 2)) {
      await tab.getByRole('button', { name: 'Open terminal', exact: true }).click();
      await tab.getByRole('textbox', { name: /terminal/i }).waitFor({ timeout: 10_000 });
    }
    const callers = rows.slice(2);
    const starts = Promise.all(callers.map(({ tab }) => accepted(tab)));
    const turns = Promise.all(callers.map(({ tab }, i) => fx.send(tab, [], 'Workspace reply ' + i)));
    void turns.catch(() => {});
    const settings = rows[0].tab.evaluate(async () => {
      const result = await fetch('/api/ai-providers/settings', { signal: AbortSignal.timeout(10_000) });
      await result.arrayBuffer();
      return result.status;
    });
    const [responses, status] = await Promise.all([starts, settings]);
    assert.equal(status, 200);
    assert.deepEqual(responses.map(row => row.status()), [202, 202]);
    await Promise.all(responses.map(row => assertBrowserRequest(row.request())));
    for (const { events } of await turns) {
      assert.deepEqual(events.filter(row => row.kind === 'end').map(row => row.data.status), ['succeeded']);
    }
    for (const { tab } of rows.slice(0, 2)) {
      assert.equal(await tab.getByRole('button', { name: 'Close terminal' }).isVisible(), true);
    }
  } finally { report(); }
});
