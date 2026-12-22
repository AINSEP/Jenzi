import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { assertBrowserRequest, browserTab } from './browser-tab.mjs';
import { recordNpm, registryFixture, scratchRoot } from './package-registry-fixture.mjs';
import { parseEvents } from './shell-tools.mjs';

const packages = [{ name: 'date-fns', version: '4.1.0' }, { name: 'zustand', version: '5.0.5' }];
const answer = 'workspace.confirmation_answer';
const wait = { timeout: 12_000 };
const posted = tool => request => request.method() === 'POST' && request.url().endsWith('/api/tools/call')
  && request.postDataJSON()?.tool === tool;

// Drop only an already admitted receipt or the first live read. The real server,
// iframe, tool bridge, answer POST and temporary package registry stay in use.
async function interrupt(tab, lost) {
  await tab.evaluate(lost => {
    const send = window.fetch;
    window.fetch = async (url, options) => {
      if (url !== '/api/tools/call' || typeof options?.body !== 'string') return send(url, options);
      const { tool } = JSON.parse(options.body);
      if (tool !== 'agent.reply.' + lost) return send(url, options);
      window.fetch = send;
      if (lost === 'start') {
        const response = await send(url, options);
        if (response.status !== 202) return response;
        await response.body.cancel();
        throw new TypeError('Fixture lost the accepted reply receipt');
      }
      const first = new AbortController();
      window.dropFirstFollow = () => first.abort();
      return send(url, { ...options, signal: AbortSignal.any([options.signal, first.signal]) });
    };
  }, lost);
}

async function ready(tab, replyId) {
  const frame = tab.locator('[data-agent-element="chat-transcript"] iframe[title="Confirm action"]');
  const button = name => frame.contentFrame().getByRole('button', { name, exact: true });
  for (const label of ['Approve', 'Deny']) await button(label).click({ trial: true, ...wait });
  assert.equal(await frame.count(), 1);
  assert.equal(await frame.evaluate(node => node.closest('[data-message-id]')?.dataset.messageId), replyId);
  return { frame, approve: button('Approve') };
}

// Simulate a request stuck in the browser connection pool, before the server
// admits it. An immediate HTTP rejection exercises a different recovery path.
async function stalledAnswer(tab, replyId) {
  const { approve } = await ready(tab, replyId);
  const release = Promise.withResolvers();
  let held = false;
  await tab.route('**/api/tools/call', async route => {
    if (held || !posted(answer)(route.request())) return route.fallback();
    held = true;
    await release.promise;
    await route.abort();
  });
  try {
    const [first] = await Promise.all([tab.waitForRequest(posted(answer), wait), approve.click(wait)]);
    const card = tab.getByRole('group', { name: 'Confirm action', exact: true });
    await card.getByRole('alert').waitFor(wait);
    await ready(tab, replyId);
    return first.postDataJSON().input;
  } finally { release.resolve(); }
}

for (const lost of ['start', 'follow', 'answer']) {
  test('browser package approval survives loss of the ' + lost + ' response in the initiating tab', { timeout: 95_000 }, async t => {
    const { requests } = await registryFixture(t, { packages });
    const fx = await actionFixture(t, { scratchRoot, selectFixtureModel: true });
    const calls = await recordNpm(fx.scratch);
    const { id } = await fx.call('apps.create', { name: 'Approval reconnect', platform: 'react' });
    const tab = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
    const dock = tab.getByRole('complementary', { name: 'Assistant' });
    if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    const step = { toolId: 'workspace.add_package', input: { packages }, target: randomUUID() };
    const prompt = 'Add date-fns and zustand, ask me first.\n\nFixture tool calls ' + Buffer.from(JSON.stringify([step])).toString('base64url');
    await dock.locator('textarea.jini-composer-input').fill(prompt);
    if (lost !== 'answer') await interrupt(tab, lost);
    const starts = [];
    tab.on('request', req => { if (posted('agent.reply.start')(req)) starts.push(req); });
    const [start] = await Promise.all([
      tab.waitForResponse(res => posted('agent.reply.start')(res.request()), wait),
      dock.getByRole('button', { name: 'Send', exact: true }).click(),
    ]);
    assert.equal(start.status(), 202);
    const { windowId, threadId, replyId } = start.request().postDataJSON().input;
    const { runId } = await fx.call('agent.reply.status', { id, threadId, replyId });
    const run = { id, threadId, runId };
    let finished = false;
    try {
      let sibling;
      if (lost === 'follow') {
        await ready(tab, replyId);
        sibling = await fx.sibling(tab, '/apps');
        // The /apps list has no bound app. Reading a run cannot subscribe that page to an app's approvals.
        await sibling.evaluate(async input => {
          const response = await fetch('/api/tools/call', { method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
            body: JSON.stringify({ tool: 'agent.reply.follow', input }) });
          if (!response.ok) throw new Error('The sibling could not follow the run');
          window.observed = response.text();
        }, { ...run, after: 0, live: true, windowId: randomUUID() });
        const [retry] = await Promise.all([tab.waitForRequest(posted('agent.reply.follow'), wait),
          tab.evaluate(() => window.dropFirstFollow())]);
        assert.equal(retry.postDataJSON().input.runId, runId);
        assert.ok(retry.postDataJSON().input.after > 0);
      }
      const retryInput = lost === 'answer' ? await stalledAnswer(tab, replyId) : undefined;
      const { frame, approve } = await ready(tab, replyId);
      assert.deepEqual(requests, []);
      const [response] = await Promise.all([tab.waitForResponse(res => posted(answer)(res.request()), wait), approve.click(wait)]);
      await assertBrowserRequest(response.request());
      const { input } = response.request().postDataJSON();
      if (retryInput) assert.deepEqual(input, retryInput, 'The retry must answer the same still-live ticket');
      assert.equal(input.windowId, windowId);
      assert.equal(response.status(), 200);
      await frame.waitFor({ state: 'detached', ...wait });
      await dock.locator('[data-run-status="succeeded"]').last().waitFor({ timeout: 35_000 });
      await dock.getByText('Fixture engine replied.', { exact: false }).first().waitFor({ timeout: 35_000 });
      assert.equal((await fx.call('agent.reply.status', run)).status, 'succeeded');
      finished = true;
      assert.equal(starts.length, 1);
      if (sibling) {
        const frames = parseEvents(await sibling.evaluate(() => window.observed));
        assert.ok(frames.some(row => row.kind === 'end'));
        assert.ok(!frames.some(row => row.kind === 'window'));
      }
      const replay = await tab.context().request.post(fx.url + '/api/tools/call', {
        headers: { origin: fx.url, 'sec-fetch-site': 'same-origin' }, data: { tool: answer, input },
      });
      assert.equal(replay.status(), 400);
      const records = (await fx.log()).filter(row => row.target === step.target);
      assert.equal(records.length, 1);
      toolOutput(records[0].result, step.toolId);
      assert.equal((await calls()).length, 1);
      for (const { name, version } of packages) {
        const manifest = join(fx.profile, id, 'deps', 'node_modules', name, 'package.json');
        assert.equal(JSON.parse(await readFile(manifest, 'utf8')).version, version);
      }
    } finally {
      if (!finished) await fx.call('agent.reply.stop', run);
    }
  });
}
