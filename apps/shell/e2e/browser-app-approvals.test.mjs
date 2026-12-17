import assert from 'node:assert/strict';
import { followAppLink } from './fixtures/app-link.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { assertBrowserRequest, browserTab } from './browser-tab.mjs';
import { recordNpm, registryFixture, scratchRoot } from './package-registry-fixture.mjs';

const timeout = { timeout: 100_000 };
const wait = { timeout: 12_000 };
const answer = 'workspace.confirmation_answer';
const workspace = id => '/workspace?app=' + id + '&tab=code';
const card = tab => tab.locator('[data-card-id]');
const packages = tab => tab.locator('iframe[title="Confirm action"]');
const posted = tool => request => request.method() === 'POST' && request.url().endsWith('/api/tools/call')
  && request.postDataJSON()?.tool === tool;

async function withoutChat(tab) {
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await dock.waitFor({ state: 'hidden', ...wait });
  const follows = [];
  // App-wide approval delivery is independent of transcript restoration. Catch
  // a sibling loading the caller's saved messages even if it never reattaches.
  tab.on('request', request => {
    for (const tool of ['chat.messages', 'agent.reply.follow']) {
      if (posted(tool)(request)) follows.push(tool);
    }
  });
  return follows;
}

// Failure to deliver a card must not leave the fixture waiting the full approval TTL.
async function reviewTurn(fx, tab, steps, text, check) {
  const started = tab.waitForRequest(posted('agent.reply.start'), wait);
  const turn = fx.send(tab, steps, text);
  void turn.catch(() => {});
  const { id, threadId, replyId, windowId } = (await started).postDataJSON().input;
  try {
    await check(windowId);
    return await turn;
  } finally {
    const run = await fx.call('agent.reply.status', { id, threadId, replyId });
    if (['queued', 'running'].includes(run.status)) await fx.call('agent.reply.stop', { id, threadId, runId: run.runId });
  }
}

async function decide(tab, label) {
  const panel = card(tab);
  await panel.getByRole('radio', { name: label, exact: true }).click(wait);
  const [response] = await Promise.all([
    tab.waitForResponse(res => posted(answer)(res.request()), wait),
    panel.getByRole('button', { name: 'Continue', exact: true }).click(wait),
  ]);
  assert.equal(response.status(), 200);
  return response.request();
}

test('a stalled radio answer unlocks the same ticket without submitting a decision automatically', timeout, async t => {
  const fx = await actionFixture(t, { scratchRoot, sandbox: true, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Stalled decision', platform: 'vue' });
  const root = join(fx.profile, id, 'files');
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  manifest.scripts.test = 'node src/verify.js';
  await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
  await writeFile(join(root, 'src/verify.js'), 'throw Error("Test was never authorized");\n');
  const tab = await browserTab(fx, workspace(id));
  const release = Promise.withResolvers();
  const attempts = [];
  await tab.route('**/api/tools/call', async route => {
    if (!posted(answer)(route.request())) return route.fallback();
    attempts.push(route.request().postDataJSON().input);
    if (attempts.length !== 1) return route.fallback();
    await release.promise;
    await route.abort();
  });
  const step = { toolId: 'workspace.run_tests', input: {} };
  const { results } = await reviewTurn(fx, tab, [step], 'Ask before running tests.', async () => {
    const panel = card(tab);
    const deny = panel.getByRole('radio', { name: 'Deny', exact: true });
    try {
      await deny.click(wait);
      await Promise.all([tab.waitForRequest(posted(answer), wait),
        panel.getByRole('button', { name: 'Continue', exact: true }).click(wait)]);
      await deny.click({ ...wait, trial: true });
      assert.equal(attempts.length, 1);
    } finally { release.resolve(); }
    const retry = await decide(tab, 'Deny');
    assert.deepEqual(retry.postDataJSON().input, attempts[0]);
    assert.equal(attempts.length, 2);
    await panel.waitFor({ state: 'detached', ...wait });
  });
  assert.equal(toolOutput(results[0], step.toolId).status, 'declined');
});

test('test approval reaches every surface of its app, survives reload and runs once in the initiating turn', timeout, async t => {
  const fx = await actionFixture(t, { scratchRoot, sandbox: true, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Pending test review', platform: 'vue' });
  const other = await fx.call('apps.create', { name: 'Unrelated app', platform: 'react' });
  const root = join(fx.profile, id, 'files');
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  manifest.scripts.test = 'node src/verify.js';
  await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
  const marker = join(fx.scratch, 'approved-runs');
  await writeFile(join(root, 'src/verify.js'),
    `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(marker)}, 'ran');\n`);
  const caller = await browserTab(fx, workspace(id));
  const sibling = await fx.sibling(caller, '/secrets?app=' + id);
  const launcher = await fx.page(workspace(id));
  const unrelated = await fx.sibling(caller, workspace(other.id));
  const follows = await withoutChat(sibling);
  const desktopFollows = await withoutChat(launcher);
  const steps = [{ toolId: 'workspace.run_tests', input: {} }, { toolId: 'apps.open', input: { appId: id, tab: 'Diff' } }];
  const { results, events } = await reviewTurn(fx, caller, steps, 'Run the saved tests and open Diff.', async originWindow => {
    for (const tab of [caller, sibling, launcher]) {
      await card(tab).getByText(/node src\/verify\.js/).first().waitFor(wait);
      assert.equal(await card(tab).count(), 1);
      assert.equal(await card(tab).getByRole('button', { name: 'Continue' }).isDisabled(), true);
    }
    assert.equal(await card(unrelated).count(), 0);
    assert.deepEqual([...follows, ...desktopFollows], []);
    await sibling.reload();
    await card(sibling).getByText(/node src\/verify\.js/).first().waitFor(wait);
    assert.equal(await sibling.getByRole('complementary', { name: 'Assistant' }).isVisible(), false);
    assert.deepEqual(follows, []);
    await assert.rejects(readFile(marker), { code: 'ENOENT' });
    const request = await decide(sibling, 'Allow once');
    await assertBrowserRequest(request);
    const { input } = request.postDataJSON();
    assert.ok(input.windowId && input.windowId !== originWindow);
    for (const tab of [caller, sibling, launcher]) await card(tab).waitFor({ state: 'detached', ...wait });
    assert.equal((await fx.request(answer, { ...input, decision: 'deny' })).status, 400);
    assert.equal((await fx.request(answer, input)).status, 400);
  });
  assert.equal(toolOutput(results[0], steps[0].toolId).status, 'passed');
  assert.deepEqual([...follows, ...desktopFollows], []);
  assert.equal(await readFile(marker, 'utf8'), 'ran');
  const diff = '/workspace?app=' + id + '&tab=diff';
  for (const other of [sibling, launcher, unrelated]) {
    assert.equal(await other.locator('[data-agent-element="chat-transcript"] a[href="' + diff + '"]').count(), 0);
  }
  await followAppLink(caller, events, fx.url + workspace(id), diff);
  assert.equal(sibling.url(), fx.url + '/secrets?app=' + id);
  assert.equal(launcher.url(), fx.url + workspace(id));
  assert.equal(unrelated.url(), fx.url + workspace(other.id));
});

test('a lobby creation shares package review with the newly bound app only and respects the launcher denial', timeout, async t => {
  const requested = [{ name: 'date-fns', version: '4.1.0' }, { name: 'zustand', version: '5.0.5' }];
  const { requests } = await registryFixture(t, { packages: requested });
  const fx = await actionFixture(t, { scratchRoot, selectFixtureModel: true });
  const calls = await recordNpm(fx.scratch);
  const other = await fx.call('apps.create', { name: 'Other project', platform: 'react' });
  const caller = await browserTab(fx, '/chat');
  const unrelated = await fx.sibling(caller, workspace(other.id));
  const steps = [{ toolId: 'apps.create', input: { name: 'New project', platform: 'react' } },
    { toolId: 'workspace.add_package', input: { packages: requested } }];
  const { results } = await reviewTurn(fx, caller, steps, 'Create New project and add date-fns and zustand, ask me first.', async windowId => {
    await packages(caller).waitFor(wait);
    const app = (await fx.call('apps.list', {})).find(row => row.id !== other.id);
    assert.ok(app);
    const launcher = await fx.page(workspace(app.id));
    const frame = packages(launcher).contentFrame();
    await frame.getByRole('checkbox', { name: 'zustand@5.0.5', exact: true }).waitFor(wait);
    assert.equal(await packages(unrelated).count(), 0);
    assert.deepEqual(await calls(), []);
    const [response] = await Promise.all([
      launcher.waitForResponse(res => posted(answer)(res.request()), wait),
      frame.getByRole('button', { name: 'Deny', exact: true }).click(wait),
    ]);
    assert.equal(response.status(), 200);
    const { input } = response.request().postDataJSON();
    assert.equal(input.decision, 'deny');
    assert.ok(input.windowId && input.windowId !== windowId);
    for (const tab of [caller, launcher]) await packages(tab).waitFor({ state: 'detached', ...wait });
    assert.equal((await fx.request(answer, { ...input, decision: 'approve', selections: ['date-fns'] })).status, 400);
  });
  assert.ok(toolOutput(results[0], steps[0].toolId).id);
  assert.match(JSON.stringify(results[1]), /denied|declined/i);
  assert.deepEqual(requests, []);
  assert.deepEqual(await calls(), []);
});
