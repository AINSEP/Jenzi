import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { protectedStoreBrowser, withAinsepCatalog } from '../server/ainsep-bridge.ts';
import { routeHost } from '../server/daemon-http.ts';
import { createPortPlan } from '../server/port-plan.ts';
import { bindSecrets } from '../server/composition/slices/secrets.ts';
import { actionFixture, toolOutput, unseal } from './action-fixture.mjs';
import { installBundles, pins } from './fixtures/store-plugins/catalog.mjs';
import { fakeConsoles } from './fixtures/store-console/server.mjs';
import { fakeWorker, hash } from './fixtures/store-eas-worker.mjs';
import { browserTab, assertBrowserRequest } from './browser-tab.mjs';

const play = 'google-play-publishing';
const apple = 'apple-app-store-publishing';
const tool = 'store.fixture';

async function fixture(context) {
  // Jini seals installed guidance. Close the clients and listeners before deleting
  // their roots, and run every disposer even if another resource fails to close.
  const resources = new AsyncDisposableStack();
  context.after(() => resources.disposeAsync());
  const t = { after: dispose => resources.defer(dispose), diagnostic: message => context.diagnostic(message) };
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot);
  const root = await mkdtemp(join(scratchRoot, 'store-fixture-'));
  t.after(async () => {
    await unseal(root);
    await rm(root, { force: true, recursive: true });
  });
  const repoRoot = join(root, 'repo');
  await mkdir(repoRoot);
  const portPlan = createPortPlan(Number(process.env.JENZI_PORT ?? 5880), process.env.JENZI_PORT_RANGE ?? '5880-5889');
  t.diagnostic('Store fixture: install pinned bundles');
  const catalog = await installBundles(join(root, 'pins'));
  const consoles = await fakeConsoles(t, portPlan);
  const key = 'synthetic-' + randomUUID();
  const worker = fakeWorker(consoles, new Set([hash(key)]));
  const host = { origin: consoles.origin, browser: consoles.browser, inspect: consoles.inspect, load: catalog.load,
    submit: worker.submit, read: worker.read, build: worker.build };
  const noProvider = () => assert.fail('Unexpected provider request.');
  t.diagnostic('Store fixture: start scoped shell');
  const fx = await actionFixture(t, { scratchRoot, sandbox: true, selectFixtureModel: true, shellOptions: {
    repoRoot, portPlan, storeFixture: host, skillFetch: noProvider,
    providerAdapters: { anthropic: noProvider, openai: noProvider, azure: noProvider, google: noProvider },
  } });
  const pending = new AbortController();
  t.after(() => pending.abort());
  const id = (await fx.call('apps.create', { name: 'Pocket fixture', platform: 'expo' })).id;
  const windowId = randomUUID();
  const status = store => fx.call(tool, { id, store, windowId, action: 'status' });
  async function change(store, action, fields = {}) {
    return fx.call(tool, { id, store, windowId, action, challenge: (await status(store)).challenge, ...fields });
  }
  async function review(store) {
    const { challenge } = await status(store);
    const res = await fx.request(tool, { id, store, windowId, action: 'review', challenge }, 'text/event-stream',
      AbortSignal.any([pending.signal, AbortSignal.timeout(30_000)]));
    assert.equal(res.status, 200);
    const stream = decodeSseStream({ source: res.body })[Symbol.asyncIterator]();
    const first = await stream.next();
    assert.equal(first.value?.event, 'window', first.value?.data);
    const card = JSON.parse(first.value.data);
    assert.equal(card.type, 'confirmation');
    assert.ok(!card.html.includes(key));
    const answer = (decision, owner = windowId) => fx.request('workspace.confirmation_answer', {
      windowId: owner, token: card.token, decision,
    });
    return { card, answer, async finish(decision = 'approve') {
      assert.equal((await answer(decision)).status, 200);
      const events = [];
      for await (const frame of { [Symbol.asyncIterator]: () => stream }) events.push(frame);
      assert.equal(events.filter(frame => frame.event === 'window' && JSON.parse(frame.data).html).length, 0);
      const last = events.at(-1);
      assert.ok(last && ['result', 'error'].includes(last.event));
      assert.ok(!last.data.includes(card.token));
      return JSON.parse(last.data);
    } };
  }
  return { fx, id, key, catalog, consoles, worker, status, change, review, host };
}

test('Mobile Secrets pins independent skills and protects keys, approvals and both local store journeys', { timeout: 180_000 }, async t => {
  const { fx, id, key, catalog, consoles, worker, status, change, review, host } = await fixture(t);
  assert.equal(catalog.inventory.length, 4);
  assert.ok(catalog.inventory.every(row => row.enabled && !row.mcpServerIds.length));
  t.diagnostic('Store fixture: open mobile Secrets');
  const page = await browserTab(fx, '/secrets?app=' + id);
  const panel = page.getByRole('region', { name: 'Google Play' });
  const button = name => panel.getByRole('button', { name, exact: true });
  t.diagnostic('Store fixture: select Play plugin and save synthetic key');
  await button('Use 0.1.0').click();
  await panel.getByLabel('Synthetic store key', { exact: true }).fill(key);
  await button('Save key').click();
  await button('Rotate key').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Download web ZIP' }).count(), 0);
  assert.equal((await fx.request('shipping.download', { id })).ok, false);
  assert.equal((await status(apple)).version, null);
  assert.equal((await catalog.installed(pins[apple]['0.1.0']))[0].enabled, true);
  const google = await status(play);
  assert.match(google.guidance, /Google Play Publishing 0\.1\.0/);
  const googleScope = { appId: id, store: play };
  const { page: tab } = await consoles.tabFor(googleScope);
  t.diagnostic('Store fixture: verify guarded release browser');
  const release = protectedStoreBrowser(host);
  const bridge = withAinsepCatalog({ path: '/api/delegated-tool-calls', handler: () => assert.fail('Generic release dispatch') },
    routeHost(() => 5880, {}), () => ({ allowed: true, caller: { runId: 'release' } }), () => ({ ainsep: release.run }));
  for (const name of ['browser_click', 'browser_press_key', 'browser_gesture', 'browser_batch', 'browser_upload', 'browser_handoff']) {
    const toolId = 'ainsep.' + name;
    const request = new Request('http://127.0.0.1:5880/api/delegated-tool-calls', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId: 'release', toolId, input: { key: 'Enter' } }) });
    const refused = await bridge.handler({ request });
    assert.equal(refused.ok, false);
    await assert.rejects(release.run.call(toolId, {}, false, new AbortController().signal), /release card/);
  }
  assert.equal(await tab.evaluate(async () => (await fetch('/draft', { method: 'POST' })).status), 403);
  await tab.getByRole('button', { name: 'Upload draft', exact: true }).press('Enter');
  await tab.getByText('Refused', { exact: true }).waitFor();
  await release.run.close();

  t.diagnostic('Store fixture: verify credential isolation');
  const name = 'jenzi.store.' + play + '.fixture-play.fixture-eas-submit';
  const secretId = google.credential.revision;
  const secrets = bindSecrets(fx.profile, async () => [{ id }]);
  assert.deepEqual(await secrets.list(), []);
  assert.equal(await secrets.openForTool({ appId: id, name }), undefined);
  for (const input of [{ name, appId: id }, { id: secretId, name: 'generic' }]) {
    await assert.rejects(secrets.save({ ...input, value: 'replacement' }, new AbortController().signal));
  }
  await assert.rejects(secrets.remove(secretId, new AbortController().signal));
  const wrong = await fx.request(tool, { id, windowId: randomUUID(), store: play, action: 'save', challenge: google.challenge, value: key });
  assert.equal(wrong.status, 400);
  assert.ok(!(await wrong.text()).includes(key));
  const toolId = 'store.fixture_status';
  const denied = ['ainsep.browser_click', 'ainsep.browser_press_key', 'ainsep.browser_gesture', 'ainsep.browser_batch',
    'ainsep.browser_upload', 'workspace.terminal', 'store.fixture', 'jenzi.bridge_action'];
  t.diagnostic('Store fixture: exercise run-scoped bridge');
  const { results } = await fx.turn([{ toolId, input: { store: play }, read: true }, { toolId: 'secrets.list', input: {}, read: true },
    ...denied.map(toolId => ({ toolId, input: { key: 'Enter' } }))], id);
  for (const [index, name] of denied.entries()) assert.equal(results[index + 2].isError, true, name);
  assert.deepEqual(consoles.writes, []);
  assert.deepEqual(toolOutput(results[0], toolId), google.credential);
  assert.deepEqual(toolOutput(results[1], 'secrets.list'), []);
  assert.ok(!JSON.stringify([results, await fx.log()]).includes(key));

  t.diagnostic('Store fixture: check approvals and stale cards');
  await change(apple, 'select', { version: '0.1.0' });
  await change(apple, 'save', { value: key });
  const ios = await review(apple);
  const obsolete = await review(play);
  assert.equal((await obsolete.answer('approve', randomUUID())).status, 400);
  assert.match((await change(play, 'select', { version: '0.1.1' })).guidance, /Google Play Publishing 0\.1\.1/);
  assert.ok((await obsolete.finish()).error);
  assert.equal((await obsolete.answer('approve')).status, 400);
  assert.match((await change(play, 'select', { version: '0.1.0' })).guidance, /Google Play Publishing 0\.1\.0/);
  const stale = await review(play);
  await tab.evaluate(() => { document.body.dataset.pageRevision = 'new-page'; });
  assert.ok((await stale.finish()).error);
  const declined = await review(play);
  assert.ok((await declined.finish('deny')).error);
  assert.deepEqual(consoles.writes, []);
  assert.deepEqual(worker.calls, []);

  t.diagnostic('Store fixture: verify Apple reconciliation and group assignment');
  worker.interrupt();
  assert.equal((await ios.finish()).status, 'unknown');
  assert.equal((await status(apple)).status, 'processing');
  assert.equal((await status(apple)).next, null);
  consoles.finishProcessing(worker.calls[0]);
  assert.equal((await status(apple)).status, 'processed');
  assert.ok((await (await review(apple)).finish('deny')).error);
  assert.equal(consoles.writes.length, 1);
  const group = await review(apple);
  assert.match(group.card.html, /TestFlight/);
  assert.equal((await group.finish()).status, 'assigned');
  assert.equal((await group.answer('approve')).status, 400);

  t.diagnostic('Store fixture: verify initial and repeat Play drafts');
  const refreshed = page.waitForResponse(response => {
    const request = response.request();
    if (request.method() !== 'POST' || !response.url().endsWith('/api/tools/call')) return false;
    const body = request.postDataJSON();
    return body?.tool === tool && body.input?.id === id && body.input.store === play && body.input.action === 'status';
  });
  await button('Refresh status').click();
  const refresh = await refreshed;
  assert.equal(refresh.status(), 200);
  await assertBrowserRequest(refresh.request());
  assert.equal((await refresh.json()).next, 'manual');
  await button('Upload first AAB to Play internal draft').click();
  const form = page.getByRole('dialog', { name: 'Confirm action' });
  await form.waitFor();
  // The server closes the card on another stream, which can arrive before its reply to the answer.
  // Hold that reply until the card is gone. An answer already sent must still complete.
  const started = channel('http.server.request.start');
  const closed = Promise.withResolvers();
  function holdReply({ request, response }) {
    if (request.url !== '/api/tools/call' || request.headers.host !== new URL(fx.url).host) return;
    const { end } = response;
    response.end = (...args) => {
      void closed.promise.then(() => end.apply(response, args));
      return response;
    };
  }
  started.subscribe(holdReply);
  try {
    const [answer] = await Promise.all([
      page.waitForRequest(r => r.url() === fx.url + '/api/tools/call' && r.postDataJSON()?.tool === 'workspace.confirmation_answer'),
      form.frameLocator('iframe').getByRole('button', { name: 'Allow once', exact: true }).click(),
    ]);
    await form.waitFor({ state: 'detached', timeout: 5_000 });
    closed.resolve();
    await assertBrowserRequest(answer);
  } finally {
    started.unsubscribe(holdReply);
    closed.resolve();
  }
  await panel.getByText('0.1.0 · draft').waitFor();
  assert.equal(await tab.getByLabel('Signed AAB', { exact: true }).evaluate(input => input.files[0].name), 'signed.aab');
  worker.advance(googleScope);
  const repeat = await review(play);
  assert.match(repeat.card.html, /repeat AAB/);
  const shared = page.locator('iframe[title="Confirm action"][srcdoc*="' + repeat.card.token + '"]');
  await shared.contentFrame().getByRole('button', { name: 'Allow once', exact: true }).click({ trial: true, timeout: 12_000 });
  assert.equal((await repeat.finish()).status, 'draft');
  await shared.waitFor({ state: 'detached', timeout: 12_000 });
  assert.equal((await repeat.answer('approve')).status, 400);
  assert.deepEqual(consoles.writes.map(row => row.effect), ['upload', 'group', 'manual', 'draft']);
  assert.deepEqual(worker.calls.map(row => row.effect), ['upload', 'draft']);
  assert.equal((await status(play)).next, null);
  assert.equal((await status(apple)).next, null);
  t.diagnostic('Store fixture: rotate, revoke and verify persistence');
  const rotated = await change(play, 'save', { value: 'synthetic-' + randomUUID() });
  assert.notEqual(rotated.credential.revision, secretId);
  worker.advance(googleScope);
  const pending = await review(play);
  assert.equal((await change(play, 'revoke')).credential.ready, false);
  assert.ok((await pending.finish()).error);
  assert.equal((await pending.answer('approve')).status, 400);
  assert.deepEqual(consoles.writes.map(row => row.effect), ['upload', 'group', 'manual', 'draft']);
  assert.deepEqual(worker.calls.map(row => row.effect), ['upload', 'draft']);
  await change(play, 'save', { value: key });
  await button('Refresh status').click();
  await button('Revoke key').click();
  await button('Save key').waitFor();
  assert.equal((await status(play)).credential.ready, false);
  assert.equal((await status(apple)).credential.ready, true);
  assert.deepEqual(consoles.egress, []);
  for (const path of ['secrets.json', ...[apple, play].map(store => join(id, store, 'data', 'store-state.json'))]) {
    assert.ok(!(await readFile(join(fx.profile, path), 'utf8')).includes(key));
  }
  assert.ok(!(await readdir(join(fx.profile, id, 'files'), { recursive: true })).some(file => file.endsWith('store-state.json')));
  assert.ok(!JSON.stringify([worker.calls, consoles.writes, await page.content(), await tab.content()]).includes(key));
});
