import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { assertBrowserRequest, browserTab } from './browser-tab.mjs';
import { scratchRoot } from './package-registry-fixture.mjs';
import { parseEvents } from './shell-tools.mjs';

const answer = 'workspace.confirmation_answer';
const wait = { timeout: 12_000 };
const posted = tool => request => request.method() === 'POST' && request.url().endsWith('/api/tools/call')
  && request.postDataJSON()?.tool === tool;

// Drop only an already admitted receipt or the first live read. The real server,
// radio card, tool bridge and answer POST stay in use.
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

async function ready(tab) {
  const card = tab.locator('[data-agent-element="chat-transcript"] [data-card-id]');
  const radio = name => card.getByRole('radio', { name, exact: true });
  for (const label of ['Allow once', 'Deny']) await radio(label).click({ trial: true, ...wait });
  assert.equal(await card.count(), 1);
  return { card, async approve() {
    await radio('Allow once').click(wait);
    await card.getByRole('button', { name: 'Continue', exact: true }).click(wait);
  } };
}

// Simulate a request stuck in the browser connection pool, before the server
// admits it. An immediate HTTP rejection exercises a different recovery path.
async function stalledAnswer(tab) {
  const { card, approve } = await ready(tab);
  const release = Promise.withResolvers();
  let held = false;
  await tab.route('**/api/tools/call', async route => {
    if (held || !posted(answer)(route.request())) return route.fallback();
    held = true;
    await release.promise;
    await route.abort();
  });
  try {
    const [first] = await Promise.all([tab.waitForRequest(posted(answer), wait), approve()]);
    await card.getByText(/Answer not confirmed/).first().waitFor(wait);
    await ready(tab);
    return first.postDataJSON().input;
  } finally { release.resolve(); }
}

for (const lost of ['start', 'follow', 'answer']) {
  test('browser delete approval survives loss of the ' + lost + ' response in the initiating tab', { timeout: 95_000 }, async t => {
    const fx = await actionFixture(t, { scratchRoot, selectFixtureModel: true });
    const { id } = await fx.call('apps.create', { name: 'Approval reconnect', platform: 'react' });
    const victim = await fx.call('apps.create', { name: 'Spare app', platform: 'react' });
    const tab = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
    const dock = tab.getByRole('complementary', { name: 'Assistant' });
    if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    const step = { toolId: 'apps.trash', input: { id: victim.id }, target: randomUUID() };
    const prompt = 'Delete the spare app.\n\nFixture tool calls ' + Buffer.from(JSON.stringify([step])).toString('base64url');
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
        await ready(tab);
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
      const retryInput = lost === 'answer' ? await stalledAnswer(tab) : undefined;
      const { card, approve } = await ready(tab);
      const [response] = await Promise.all([tab.waitForResponse(res => posted(answer)(res.request()), wait), approve()]);
      await assertBrowserRequest(response.request());
      const { input } = response.request().postDataJSON();
      if (retryInput) assert.deepEqual(input, retryInput, 'The retry must answer the same still-live ticket');
      assert.equal(input.windowId, windowId);
      assert.equal(response.status(), 200);
      await card.waitFor({ state: 'detached', ...wait });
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
        headers: { origin: fx.url, 'sec-fetch-site': 'same-origin', connection: 'close' }, data: { tool: answer, input },
      });
      assert.equal(replay.status(), 400);
      const records = (await fx.log()).filter(row => row.target === step.target);
      assert.equal(records.length, 1);
      toolOutput(records[0].result, step.toolId);
    } finally {
      if (!finished) await fx.call('agent.reply.stop', run);
    }
  });
}
