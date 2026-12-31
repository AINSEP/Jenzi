import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { assertBrowserRequest, browserTab } from './browser-tab.mjs';
import { appLink } from './fixtures/app-link.mjs';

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
    await dock.locator('textarea.jini-composer-input').waitFor();
    rows.push({ id, tab });
  }
  return rows;
}

test('a stalled user save before start leaves a recoverable message across reload and starts only on Retry', timeout, async t => {
  const fx = await actionFixture(t, scope);
  const [{ id, tab }] = await workspaces(fx, 1);
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  const text = 'Describe the current app without changing it.';
  const starts = [];
  tab.on('request', request => {
    if (request.method() !== 'POST' || !request.url().endsWith('/api/tools/call')) return;
    const { tool, input } = request.postDataJSON();
    if (tool === 'agent.reply.start') starts.push(input);
  });
  // The shell really saves the user row. Hold the acknowledgement only in
  // this document, as when the server committed the write before a disconnect.
  await tab.evaluate(text => {
    const send = window.fetch;
    window.fetch = async (url, options) => {
      const response = await send(url, options);
      if (new URL(url, location.href).pathname !== '/api/tools/call' || typeof options?.body !== 'string' || !response.ok) return response;
      const { tool, input } = JSON.parse(options.body);
      if (tool !== 'chat.save' || input.message.role !== 'user' || input.message.content !== text) return response;
      await response.arrayBuffer();
      return new Promise((_, reject) => {
        options.signal?.throwIfAborted();
        options.signal?.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      });
    };
  }, text);
  await dock.locator('textarea.jini-composer-input').fill(text);
  const [save] = await Promise.all([
    tab.waitForResponse(res => res.url().endsWith('/api/tools/call') && res.request().method() === 'POST'
      && res.request().postDataJSON()?.tool === 'chat.save' && res.request().postDataJSON().input.message.content === text,
    { timeout: 12_000 }),
    dock.getByRole('button', { name: 'Send', exact: true }).click(),
  ]);
  await assertBrowserRequest(save.request());
  assert.equal(save.status(), 200);
  const { id: threadId } = save.request().postDataJSON().input;
  const rows = await fx.call('chat.messages', { appId: id, id: threadId });
  assert.deepEqual(rows.filter(row => row.role === 'user').map(row => row.content), [text]);
  const retry = dock.getByRole('button', { name: /^(Retry|Send again)$/i, disabled: false });
  await retry.waitFor({ timeout: 15_000 });
  assert.deepEqual(starts, [], 'An unconfirmed save must not dispatch a run');
  const settings = tab.waitForResponse(res => res.url().endsWith('/api/ai-providers/settings') && res.ok());
  await Promise.all([settings, tab.reload()]);
  await dock.getByText(text, { exact: true }).first().waitFor({ timeout: 12_000 });
  await retry.waitFor({ timeout: 12_000 });
  assert.deepEqual(starts, [], 'Reload must not submit the message');
  const [start] = await Promise.all([accepted(tab), retry.click()]);
  assert.equal(start.status(), 202);
  await dock.locator('[data-run-status="succeeded"]').last().waitFor({ timeout: 30_000 });
  await dock.getByText('Fixture engine replied.', { exact: true }).first().waitFor({ timeout: 30_000 });
  assert.deepEqual(starts.map(input => [input.id, input.threadId, input.message]), [[id, threadId, text]]);
  assert.equal((await fx.call('agent.reply.status', { id, threadId, replyId: starts[0].replyId })).status, 'succeeded');
});

test('a disconnected browser backs off while following the same run and recovers without resending', timeout, async t => {
  const fx = await actionFixture(t, scope);
  const [{ tab }] = await workspaces(fx, 1);
  const attempts = [];
  const starts = [];
  await tab.route('**/api/tools/call', route => {
    const { tool, input } = route.request().postDataJSON();
    if (tool === 'agent.reply.start') starts.push(input);
    if (tool === 'agent.reply.follow') {
      attempts.push({ runId: input.runId, at: performance.now() });
      if (attempts.length <= 4) return route.abort('connectionrefused');
    }
    return route.fallback();
  });
  const { events } = await fx.send(tab, [], 'Describe this app after a temporary connection interruption.');
  assert.equal(starts.length, 1);
  assert.equal(attempts.length, 5);
  assert.ok(attempts[0].runId && attempts.every(row => row.runId === attempts[0].runId));
  assert.equal(events.filter(row => row.kind === 'end').length, 1);
  const delays = attempts.slice(1).map((row, i) => Math.round(row.at - attempts[i].at));
  t.diagnostic(JSON.stringify({ followRetryMs: delays }));
  // A constant 300 ms loop generates about 600 failing requests in three minutes.
  assert.ok(delays[3] >= 1000 && delays[3] > delays[0], 'Repeated refusals must slow reconnect attempts');
});

test('simultaneous apps.open links never move a tab and only the owner can follow one from its calling chat', timeout, async t => {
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
  const links = [];
  for (const [index, { tab, id }] of rows.entries()) {
    const expected = '/workspace?app=' + id + '&tab=' + (index === 0 ? 'preview' : 'diff');
    const { results, events } = completed[index];
    assert.equal(toolOutput(results[0], 'apps.open').route, expected);
    const link = await appLink(tab, events, fx.url + workspace(id), expected);
    assert.equal(await link.evaluate(node => node.closest('[data-message-id]').dataset.messageId),
      responses[index].request().postDataJSON().input.replyId);
    assert.match(await link.innerText(), index === 0 ? /Preview/i : /Diff/i);
    for (const other of [rows[1 - index].tab, owner]) {
      assert.equal(await other.locator('[data-agent-element="chat-transcript"] a[href="' + expected + '"]').count(), 0);
    }
    await tab.getByRole('tabpanel', { name: 'Code' }).waitFor({ timeout: 8000 });
    links.push({ tab, link, expected });
  }
  for (const [index, { tab, link, expected }] of links.entries()) {
    await link.click();
    await tab.waitForURL(fx.url + expected, { timeout: 8000 });
    if (index === 0) assert.equal(rows[1].tab.url(), fx.url + workspace(rows[1].id));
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
