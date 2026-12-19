import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { assertBrowserRequest, browserTab } from './browser-tab.mjs';
import { recordNpm, registryFixture, scratchRoot } from './package-registry-fixture.mjs';

const packages = [
  { name: '@jenzi-fixture/brush', version: '1.2.3' },
  { name: '@jenzi-fixture/skip', version: '2.3.4' },
  { name: '@jenzi-fixture/canvas', version: '3.4.5' },
];
const add = { toolId: 'workspace.add_package', input: { packages } };
const answer = 'workspace.confirmation_answer';
const transcript = '[data-agent-element="chat-transcript"]';
const requested = [{ name: 'date-fns', version: '4.1.0' }, { name: 'zustand', version: '5.0.5' }];
const askFirst = 'Add date-fns and zustand, ask me first.';
const isCall = name => request => request.method() === 'POST' && request.url().endsWith('/api/tools/call') &&
  request.postDataJSON()?.tool === name;

async function waitForCard(tab, locator, turn) {
  await Promise.race([
    locator.waitFor({ timeout: 35_000 }),
    turn.then(({ results }) => assert.fail('Turn ended before showing an inline approval: ' + JSON.stringify(results))),
  ]);
  assert.equal(await tab.locator('dialog[open], [aria-modal="true"]:visible').count(), 0);
}

async function browserOffer(fx, id, tab) {
  const start = tab.waitForRequest(isCall('agent.reply.start'));
  const turn = fx.send(tab, [{ toolId: add.toolId, input: { packages: requested } }], askFirst);
  const frames = tab.locator(transcript).locator('iframe[title="Confirm action"]');
  const form = frames.contentFrame();
  await waitForCard(tab, form.getByRole('button', { name: 'Approve', exact: true }), turn);
  const sent = await start;
  await assertBrowserRequest(sent);
  const { input } = sent.postDataJSON();
  assert.equal(input.id, id);
  assert.ok(input.windowId && input.threadId && input.replyId);
  assert.equal(await frames.count(), 1);
  assert.equal(await frames.evaluate(frame => frame.closest('[data-message-id]')?.dataset.messageId), input.replyId);
  for (const { name, version } of requested) {
    assert.equal(await form.getByRole('checkbox', { name: name + '@' + version, exact: true }).isChecked(), true);
  }
  return { turn, frames, input, async approve() {
    const response = tab.waitForResponse(res => isCall(answer)(res.request()));
    await form.getByRole('button', { name: 'Approve', exact: true }).click();
    return response;
  } };
}

test('the initiating browser chat can approve date-fns and zustand together with its session cookie alone',
  { timeout: 150_000 }, async t => {
    const { requests } = await registryFixture(t, { packages: requested });
    const fx = await actionFixture(t, { scratchRoot, selectFixtureModel: true });
    const calls = await recordNpm(fx.scratch);
    const { id } = await fx.call('apps.create', { name: 'Browser packages', platform: 'react' });
    const tab = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
    const card = await browserOffer(fx, id, tab);
    assert.deepEqual(requests, []);
    assert.deepEqual(await calls(), []);
    const post = input => tab.context().request.post(fx.url + '/api/tools/call', {
      headers: { origin: fx.url, 'sec-fetch-site': 'same-origin' }, data: { tool: answer, input },
    });
    let wrongWindow;
    await tab.route('**/api/tools/call', async route => {
      if (isCall(answer)(route.request())) {
        const { input } = route.request().postDataJSON();
        wrongWindow = (await post({ ...input, windowId: randomUUID() })).status();
      }
      await route.fallback();
    });
    const received = await card.approve();
    await assertBrowserRequest(received.request());
    const { input } = received.request().postDataJSON();
    assert.equal(input.windowId, card.input.windowId);
    assert.equal(wrongWindow, 400);
    assert.equal(received.status(), 200);
    assert.equal((await post(input)).status(), 400, 'A used ticket cannot authorize another install');
    const { events, results } = await card.turn;
    assert.equal(events.filter(({ kind, data }) => kind === 'window' && data.type === 'confirmation' && data.html).length, 1);
    assert.equal(results.length, 1);
    toolOutput(results[0], add.toolId);
    await card.frames.waitFor({ state: 'detached' });
    assert.equal((await calls()).length, 1);
    for (const { name, version } of requested) {
      const file = join(fx.profile, id, 'deps', 'node_modules', name, 'package.json');
      assert.equal(JSON.parse(await readFile(file, 'utf8')).version, version);
    }
  });

test('a rejected approval post followed by card expiry never reports an owner denial to the assistant',
  { timeout: 85_000 }, async t => {
    const { requests } = await registryFixture(t, { packages: requested });
    const fx = await actionFixture(t, { scratchRoot, selectFixtureModel: true });
    const calls = await recordNpm(fx.scratch);
    const { id } = await fx.call('apps.create', { name: 'Interrupted approval', platform: 'react' });
    const tab = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
    const sibling = await fx.sibling(tab, '/secrets?app=' + id);
    const pending = sibling.locator('iframe[title="Confirm action"]');
    // Control just the owner-card deadline. The real HTTP guard, choice store and AI bridge run normally.
    const expire = new AbortController();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    t.mock.method(AbortSignal, 'timeout', ms => ms === 90_000 ? expire.signal : timeout(ms));
    const card = await browserOffer(fx, id, tab);
    await tab.route('**/api/tools/call', route => isCall(answer)(route.request())
      ? route.continue({ headers: { ...route.request().headers(), authorization: 'Bearer invalid-fixture' } })
      : route.fallback());
    const response = await card.approve();
    assert.equal(response.request().postDataJSON().input.decision, 'approve');
    assert.equal(response.status(), 403);
    await tab.locator(transcript).getByRole('alert').first().waitFor();
    try {
      await pending.contentFrame().getByRole('button', { name: 'Approve', exact: true }).click({ trial: true, timeout: 12_000 });
    } finally { expire.abort(new DOMException('Approval timed out', 'TimeoutError')); }
    const { results } = await card.turn;
    await card.frames.waitFor({ state: 'detached' });
    await pending.waitFor({ state: 'detached', timeout: 12_000 });
    assert.equal((await fx.request(answer, response.request().postDataJSON().input)).status, 400);
    const result = JSON.stringify(results[0]);
    assert.doesNotMatch(result, /denied|declined|refused/i);
    assert.match(result, /expired|timed out|cancelled|canceled|interrupted|unavailable|unanswered/i);
    assert.deepEqual(await calls(), []);
    assert.deepEqual(requests, []);
  });

async function offer(fx, tab) {
  const turn = fx.send(tab, [add], 'Add the brush, skip and canvas packages together.');
  const frames = tab.locator(transcript).locator('iframe[title="Confirm action"]');
  const form = frames.contentFrame();
  const check = name => form.getByRole('checkbox', { name, exact: true });
  await waitForCard(tab, check('@jenzi-fixture/brush@1.2.3'), turn);
  assert.equal(await frames.count(), 1);
  for (const { name, version } of packages) assert.equal(await check(name + '@' + version).isChecked(), true);
  assert.equal(await check('Something else').isChecked(), false);
  async function finish(button) {
    const response = tab.waitForResponse(res => res.url().endsWith('/api/tools/call') &&
      res.request().method() === 'POST' && res.request().postDataJSON()?.tool === answer);
    await form.getByRole('button', { name: button, exact: true }).click();
    const received = await response;
    assert.equal(received.status(), 200);
    const { events, results } = await turn;
    const offers = events.filter(({ kind, data }) => kind === 'window' && data.type === 'confirmation' && data.html);
    assert.equal(offers.length, 1, 'One confirmation must cover the whole request');
    await frames.waitFor({ state: 'detached' });
    return { result: results[0], input: received.request().postDataJSON().input };
  }
  return { check, form, finish };
}

test('one inline approval installs just the two checked packages in one npm invocation', { timeout: 180_000 }, async t => {
  const { requests } = await registryFixture(t, { packages });
  const fx = await actionFixture(t, { scratchRoot, selectFixtureModel: true });
  const calls = await recordNpm(fx.scratch);
  const { id } = await fx.call('apps.create', { name: 'Package choices', platform: 'react' });
  const deps = join(fx.profile, id, 'deps');
  const tab = await fx.page('/workspace?app=' + id + '&tab=code');
  const pending = await offer(fx, tab);
  await pending.check('@jenzi-fixture/skip@2.3.4').uncheck();
  assert.deepEqual(requests, []);
  assert.deepEqual(await calls(), []);

  // Hold the actual form post so the negative probes use a live ticket, not an already spent one.
  const statuses = [];
  await tab.route('**/api/tools/call', async route => {
    const { tool, input } = route.request().postDataJSON();
    if (tool !== answer) return route.fallback();
    const { token, windowId } = input;
    const brush = packages[0].name;
    for (const invalid of [{ ...input, windowId: randomUUID() }, { token, windowId, decision: 'approve' },
      { ...input, selections: [] }, { ...input, selections: [brush, 'not-offered'] },
      { ...input, selections: [brush, brush] }, { ...input, selections: [brush, 1] },
      { ...input, selections: brush }, { ...input, customAnswer: true },
      { ...input, selections: [brush, '__somethingElse'], customAnswer: '  ' }]) {
      const rejected = await fx.request(answer, invalid);
      statuses.push(rejected.status);
      await rejected.text();
    }
    // Continue through the owner session binding, which adds the launcher credential.
    await route.fallback();
  });
  const { result, input } = await pending.finish('Approve');
  toolOutput(result, add.toolId);
  assert.deepEqual(statuses, Array(9).fill(400));
  assert.deepEqual(input.selections, [packages[0].name, packages[2].name]);
  assert.equal((await fx.request(answer, input)).status, 400, 'A used ticket cannot authorize another install');
  const commands = await calls();
  assert.equal(commands.length, 1);
  assert.equal(commands[0][0], 'install');
  assert.ok(commands[0].includes('--ignore-scripts'));
  assert.deepEqual(commands[0].slice(commands[0].indexOf('--') + 1), ['@jenzi-fixture/brush@1.2.3', '@jenzi-fixture/canvas@3.4.5']);
  assert.equal(requests.includes('/@jenzi-fixture/skip'), false);
  const pins = { '@jenzi-fixture/brush': '1.2.3', '@jenzi-fixture/canvas': '3.4.5' };
  const read = async path => JSON.parse(await readFile(join(deps, path), 'utf8'));
  assert.deepEqual((await read('package.json')).dependencies, pins);
  assert.deepEqual((await read('package-lock.json')).packages[''].dependencies, pins);
  for (const [name, version] of Object.entries(pins)) {
    const installed = await read('node_modules/' + name + '/package.json');
    assert.deepEqual([installed.name, installed.version], [name, version]);
  }
  await assert.rejects(stat(join(deps, 'node_modules/@jenzi-fixture/skip')), { code: 'ENOENT' });
});

test('no approval channel, Deny and Something else never install, and the note reaches the caller', { timeout: 150_000 }, async t => {
  const { requests } = await registryFixture(t, { packages });
  const fx = await actionFixture(t, { scratchRoot, selectFixtureModel: true });
  const calls = await recordNpm(fx.scratch);
  const { id } = await fx.call('apps.create', { name: 'Package refusal', platform: 'react' });
  const read = () => fx.call('workspace.read_source', { id });
  const before = await read();
  const headless = await fx.turn([add], id);
  assert.equal(headless.approvals, 0);
  assert.match(JSON.stringify(headless.results[0]), /approval.*unavailable.*chat/i);
  assert.doesNotMatch(JSON.stringify(headless.results[0]), /denied|declined/i);
  assert.deepEqual(await calls(), []);
  assert.deepEqual(requests, []);
  const tab = await fx.page('/workspace?app=' + id + '&tab=code');
  const denied = await offer(fx, tab);
  const { result: refusal } = await denied.finish('Deny');
  assert.match(JSON.stringify(refusal), /denied|declined/i);
  const custom = await offer(fx, tab);
  const note = 'Use the existing drawing API instead.';
  await custom.check('Something else').check();
  await custom.form.getByRole('textbox').fill(note);
  const { result } = await custom.finish('Approve');
  assert.equal(toolOutput(result, add.toolId).freeText, note);
  assert.doesNotMatch(JSON.stringify(result), /denied|declined/i);
  assert.deepEqual(await calls(), []);
  assert.deepEqual(requests, []);
  await assert.rejects(stat(join(fx.profile, id, 'deps')), { code: 'ENOENT' });
  assert.deepEqual(await read(), before);
});

test('a terminal request stays in the transcript and Deny sends no terminal action', { timeout: 75_000 }, async t => {
  const fx = await actionFixture(t, { scratchRoot, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Workbench approval', platform: 'react' });
  const tab = await fx.page('/workspace?app=' + id + '&tab=code');
  const turn = fx.send(tab, [{ toolId: 'workspace.terminal', input: { action: 'open' } }], 'Open the terminal.');
  const chat = tab.locator(transcript);
  const deny = chat.getByRole('radio', { name: 'Deny', exact: true });
  await waitForCard(tab, deny, turn);
  const submit = chat.getByRole('button', { name: 'Continue', exact: true });
  assert.equal(await submit.isDisabled(), true, 'This decision must start unanswered');
  await deny.click();
  const receipt = tab.waitForResponse(res => res.url().endsWith('/api/tools/call') &&
    res.request().method() === 'POST' && res.request().postDataJSON()?.tool === answer);
  await submit.click();
  const response = await receipt;
  assert.equal(response.status(), 200);
  assert.equal(response.request().postDataJSON().input.decision, 'deny');
  const { events } = await turn;
  assert.deepEqual(events.filter(({ kind, data }) => kind === 'window' && data.type === 'terminal'), []);
});
