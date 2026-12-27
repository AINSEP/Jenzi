import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { assertBrowserRequest, browserTab } from './browser-tab.mjs';
import { scratchRoot } from './package-registry-fixture.mjs';

// Moving a second app to Trash is a delete, so it shows an approval card.
const trash = victim => ({ toolId: 'apps.trash', input: { id: victim.id } });
const appIds = async fx => (await fx.call('apps.list', {})).map(row => row.id);
const answer = 'workspace.confirmation_answer';
const transcript = '[data-agent-element="chat-transcript"]';
const isCall = name => request => request.method() === 'POST' && request.url().endsWith('/api/tools/call') &&
  request.postDataJSON()?.tool === name;

async function waitForCard(tab, locator, turn) {
  await Promise.race([
    locator.waitFor({ timeout: 35_000 }),
    turn.then(({ results }) => assert.fail('Turn ended before showing an inline approval: ' + JSON.stringify(results))),
  ]);
  assert.equal(await tab.locator('dialog[open], [aria-modal="true"]:visible').count(), 0);
}

async function browserOffer(fx, id, tab, step) {
  const start = tab.waitForRequest(isCall('agent.reply.start'));
  const turn = fx.send(tab, [step], 'Delete the spare app.');
  const cards = tab.locator(transcript).locator('[data-card-id]');
  const allow = cards.getByRole('radio', { name: 'Allow once', exact: true });
  await waitForCard(tab, allow, turn);
  const sent = await start;
  await assertBrowserRequest(sent);
  const { input } = sent.postDataJSON();
  assert.equal(input.id, id);
  assert.ok(input.windowId && input.threadId && input.replyId);
  assert.equal(await cards.count(), 1);
  return { turn, cards, input, async approve() {
    const response = tab.waitForResponse(res => isCall(answer)(res.request()));
    await allow.click();
    await cards.getByRole('button', { name: 'Continue', exact: true }).click();
    return response;
  } };
}

test('the initiating browser chat can approve a delete request with its session cookie alone',
  { timeout: 85_000 }, async t => {
    const fx = await actionFixture(t, { scratchRoot, selectFixtureModel: true });
    const { id } = await fx.call('apps.create', { name: 'Browser approval', platform: 'react' });
    const victim = await fx.call('apps.create', { name: 'Spare app', platform: 'react' });
    const step = trash(victim);
    const tab = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
    const card = await browserOffer(fx, id, tab, step);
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
    assert.equal((await post(input)).status(), 400, 'A used ticket cannot authorize another action');
    const { events, results } = await card.turn;
    assert.equal(events.filter(({ kind, data }) => kind === 'window' && data.type === 'confirmation' && data.html).length, 1);
    assert.equal(results.length, 1);
    toolOutput(results[0], step.toolId);
    assert.ok(!(await appIds(fx)).includes(victim.id));
    await card.cards.waitFor({ state: 'detached' });
  });

test('a rejected approval post followed by card expiry never reports an owner denial to the assistant',
  { timeout: 85_000 }, async t => {
    const fx = await actionFixture(t, { scratchRoot, selectFixtureModel: true });
    const { id } = await fx.call('apps.create', { name: 'Interrupted approval', platform: 'react' });
    const victim = await fx.call('apps.create', { name: 'Spare app', platform: 'react' });
    const tab = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
    const sibling = await fx.sibling(tab, '/secrets?app=' + id);
    const pending = sibling.locator('[data-card-id]');
    // Control just the owner-card deadline. The real HTTP guard, choice store and AI bridge run normally.
    const expire = new AbortController();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    t.mock.method(AbortSignal, 'timeout', ms => ms === 90_000 ? expire.signal : timeout(ms));
    const card = await browserOffer(fx, id, tab, trash(victim));
    await tab.route('**/api/tools/call', route => isCall(answer)(route.request())
      ? route.continue({ headers: { ...route.request().headers(), authorization: 'Bearer invalid-fixture' } })
      : route.fallback());
    const response = await card.approve();
    assert.equal(response.request().postDataJSON().input.decision, 'approve');
    assert.equal(response.status(), 403);
    await card.cards.getByText(/Answer not confirmed/).first().waitFor();
    try {
      await pending.getByRole('radio', { name: 'Allow once', exact: true }).click({ trial: true, timeout: 12_000 });
    } finally { expire.abort(new DOMException('Approval timed out', 'TimeoutError')); }
    const { results } = await card.turn;
    await card.cards.waitFor({ state: 'detached' });
    await pending.waitFor({ state: 'detached', timeout: 12_000 });
    assert.equal((await fx.request(answer, response.request().postDataJSON().input)).status, 400);
    const result = JSON.stringify(results[0]);
    assert.doesNotMatch(result, /denied|declined|refused/i);
    assert.match(result, /expired|timed out|cancelled|canceled|interrupted|unavailable|unanswered/i);
    assert.ok((await appIds(fx)).includes(victim.id));
  });

test('a delete request stays in the transcript and Deny keeps the app', { timeout: 75_000 }, async t => {
  const fx = await actionFixture(t, { scratchRoot, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Workbench approval', platform: 'react' });
  const victim = await fx.call('apps.create', { name: 'Spare app', platform: 'react' });
  const tab = await fx.page('/workspace?app=' + id + '&tab=code');
  const turn = fx.send(tab, [trash(victim)], 'Delete the spare app.');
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
  await turn;
  assert.ok((await appIds(fx)).includes(victim.id));
});
