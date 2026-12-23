import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { FakeCloudflare } from './fixtures/ship-fake-cloudflare.ts';
import { browserTab, assertBrowserRequest } from './browser-tab.mjs';

const target = 'cloudflare-pages';
const timeout = { timeout: 180_000 };
const token = () => 'fixture_' + randomBytes(24).toString('hex');
async function fixture(t, platform = 'react') {
  const fake = new FakeCloudflare();
  const fx = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, selectFixtureModel: true, sandbox: true,
    shellOptions: { shippingTransport: { cloudflareFixture: fake, http: { send: () => assert.fail('Unexpected network request') } } } });
  const { id } = await fx.call('apps.create', { platform, name: 'Cloudflare fixture' });
  if (platform === 'expo') {
    // Jenzi creates mobile/index.js and the face manifest on the first saved Expo revision.
    const { revision } = await fx.call('workspace.read_source', { id });
    await fx.call('workspace.write_files', { id, revision, files: {
      'mobile/src/App.tsx': "import { Text } from 'react-native'; export default function App() { return <Text>Mobile-only marker</Text>; }",
      'core/hooks.ts': 'export {};',
    } });
    await fx.call('apps.add_face', { id, face: 'web' });
  }
  const windowId = randomUUID();
  const scope = { id, target, windowId };
  const history = join(fx.profile, id, 'publish.json');
  const journal = async () => JSON.parse(await readFile(history, 'utf8'));
  const plan = () => fx.call('shipping.publish_plan', scope);
  const status = requestId => fx.call('shipping.publish_status', { id, target, requestId });
  const save = async (revision = 0) => {
    if (!revision) await fx.call('secrets.save', { appId: id, name: 'CLOUDFLARE_API_TOKEN', value: token() });
    return fx.call('shipping.cloudflare_save', { id, accountId: fake.accountId, project: fake.project, revision });
  };
  async function change(label) {
    const { revision } = await fx.call('workspace.read_source', { id });
    const script = "const root=document.getElementById('root'); const button=document.createElement('button');"
      + "button.textContent='Try it'; button.onclick=()=>{button.textContent=" + JSON.stringify(label) + "}; root.append(button);";
    await fx.call('workspace.write_files', { id, revision, files: { 'web/src/main.tsx': script } });
  }
  async function publish(planId, { owner = windowId, decision = 'approve', onCard } = {}) {
    const response = await fx.request('shipping.publish', { ...scope, windowId: owner, planId },
      'text/event-stream', AbortSignal.timeout(45_000));
    assert.equal(response.status, 200);
    const output = { cards: 0 };
    for await (const frame of decodeSseStream({ source: response.body })) {
      const data = JSON.parse(frame.data);
      if (frame.event === 'window' && data.type === 'confirmation' && data.html) {
        output.cards++;
        assert.equal(output.cards, 1);
        assert.ok(data.html.includes(fake.accountId) && data.html.includes('https://' + fake.project + '.pages.dev'));
        await onCard?.(data);
        await fx.call('workspace.confirmation_answer', { token: data.token, windowId: owner, decision });
      }
      if (frame.event === 'result' || frame.event === 'error') output[frame.event] = data;
    }
    return output;
  }
  await change('Done');
  return { fx, id, fake, scope, change, plan, publish, status, save, history, journal };
}

test('Pages uses a dedicated owner connection, single-use approval and fresh production proof', timeout, async t => {
  const { fx, id, fake, scope, change, plan, publish, status, journal } = await fixture(t);
  const missing = await fx.request('shipping.publish_plan', scope);
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).error, /Save a Cloudflare/);
  const { targets } = await fx.call('shipping.cloudflare_connection', { id });
  assert.deepEqual(targets.map(row => row.id), [target]);
  assert.deepEqual(fake.calls, []);

  const tab = await browserTab(fx, '/secrets?app=' + id);
  const section = tab.getByRole('region', { name: 'Cloudflare Pages', exact: true });
  const secret = token();
  await section.getByLabel('Account ID', { exact: true }).fill(fake.accountId);
  await section.getByLabel('Pages project', { exact: true }).fill(fake.project);
  assert.equal(await section.locator('input[name=token]').count(), 0);
  const tokenCard = tab.locator('.jenzi-secret-tokens section').filter({ has: tab.getByRole('heading', { name: 'Cloudflare API token', exact: true }) });
  const input = tokenCard.getByLabel('Cloudflare API token', { exact: true });
  await input.fill(secret).catch(() => { throw new Error('Could not fill Cloudflare token field.'); });
  await tokenCard.getByRole('button', { name: 'Save token' }).click();
  await tokenCard.getByRole('button', { name: 'Replace token' }).waitFor();
  const [connectionRequest] = await Promise.all([
    tab.waitForRequest(r => r.url() === fx.url + '/api/tools/call' && r.postDataJSON()?.tool === 'shipping.cloudflare_save'),
    section.getByRole('button', { name: 'Save Cloudflare connection' }).click(),
  ]);
  await assertBrowserRequest(connectionRequest);
  await section.getByText(/revision 1/).waitFor();
  assert.equal(await tokenCard.locator('input[name=value]').inputValue(), '');
  const metadata = await fx.call('shipping.cloudflare_connection', { id });
  const { connection } = metadata;
  assert.deepEqual(connection, { id: connection.id, project: fake.project, accountId: fake.accountId,
    purpose: 'public-web', providerId: target, revision: 1 });
  const [stored] = await fx.call('secrets.list', {});
  assert.deepEqual(await fx.call('secrets.list', {}), [{ name: 'CLOUDFLARE_API_TOKEN', id: stored.id, cloudflare: true }]);
  assert.equal(fake.calls.length, 2);
  assert.ok(fake.calls[0].endsWith('/tokens/verify'));
  assert.ok(fake.calls[1].endsWith('/pages/projects'));
  assert.ok(!(await readFile(join(fx.profile, 'secrets.json'), 'utf8')).includes(secret));
  assert.equal(await tokenCard.getByRole('button', { name: 'Show Cloudflare API token' }).evaluate(el => getComputedStyle(el).position), 'absolute');
  const agent = async (toolId, input) => (await fx.send(tab, [{ toolId, input: { target, ...input }, read: toolId !== 'shipping.publish' }])).results[0];
  const proposal = toolOutput(await agent('shipping.publish_plan'), 'shipping.publish_plan');
  assert.equal(proposal.effect, 'create');
  assert.equal(proposal.url, 'https://disposable-jenzi-project.pages.dev');
  const decline = agent('shipping.publish', { planId: proposal.planId });
  const deny = tab.frameLocator('iframe[title="Confirm action"]').getByRole('button', { name: 'Deny', exact: true });
  await deny.click();
  assert.equal(toolOutput(await decline, 'shipping.publish').phase, 'cancelled');
  const before = await plan();
  assert.equal(before.projectId, null);
  assert.equal(before.credentialRevision, 1);
  assert.equal(before.effect, 'create');
  assert.equal(before.url, 'https://' + fake.project + '.pages.dev');
  for (const key of ['digest', 'sourceDigest', 'dependencyDigest']) assert.match(before[key], /^[a-f0-9]{64}$/);
  const wrong = await publish(before.planId, { owner: randomUUID() });
  assert.equal(wrong.cards, 0);
  assert.equal(wrong.error.code, 'SHIP_PLAN_STALE');
  const shared = tab.locator('iframe[title="Confirm action"]');
  const denied = await publish(before.planId, { decision: 'deny', onCard: async ({ token }) => {
    await shared.contentFrame().getByRole('button', { name: 'Deny', exact: true }).click({ trial: true, timeout: 12_000 });
    assert.ok((await shared.getAttribute('srcdoc')).includes(token));
    const other = await fx.request('workspace.confirmation_answer', { token, windowId: randomUUID(), decision: 'approve' });
    assert.equal(other.status, 400);
  } });
  assert.equal(denied.cards, 1);
  assert.equal(denied.result.phase, 'cancelled');
  await shared.waitFor({ state: 'detached', timeout: 12_000 });
  assert.equal((await publish(before.planId)).error.code, 'SHIP_PLAN_STALE');
  const replay = await fx.request('shipping.publish', { ...scope, planId: before.planId });
  assert.equal(replay.status, 409);
  assert.equal((await replay.json()).code, 'SHIP_PLAN_STALE');

  const changed = await publish((await plan()).planId, { onCard: () => change('Saved') });
  assert.equal(changed.error.code, 'SHIP_PLAN_STALE');
  const frozen = await plan();
  assert.notEqual(frozen.digest, before.digest);
  assert.notEqual(frozen.revision, before.revision);
  assert.equal(frozen.dependencyDigest, before.dependencyDigest);
  const replacement = token();
  const rotated = await publish(frozen.planId, { onCard: () => fx.call('secrets.save', { id: stored.id, value: replacement }) });
  assert.equal(rotated.error.code, 'SHIP_PLAN_STALE');
  assert.ok(fake.calls.every(path => path.startsWith('GET ')));

  await fx.call('shipping.cloudflare_save', { id, accountId: fake.accountId, project: fake.project, revision: 1 });
  const reviewed = toolOutput(await agent('shipping.publish_plan'), 'shipping.publish_plan');
  const { planId } = reviewed;
  assert.equal(reviewed.credentialRevision, 2);
  const turn = agent('shipping.publish', { planId });
  const card = tab.frameLocator('iframe[title="Confirm action"]');
  const allow = card.getByRole('button', { name: 'Allow once', exact: true });
  await Promise.race([allow.waitFor(), turn.then(() => assert.fail('Published without a card'))]);
  assert.ok((await card.locator('body').innerText()).includes(reviewed.url));
  await allow.click();
  const uploaded = toolOutput(await turn, 'shipping.publish');
  assert.equal(uploaded.phase, 'uploaded');
  assert.equal(uploaded.live, false);
  assert.equal(uploaded.requestId, planId);
  assert.equal(uploaded.url, undefined);
  assert.equal(fake.creates, 1);
  assert.equal(fake.deployments, 1);
  assert.deepEqual([...fake.files.keys()].sort(), ['/app.js', '/index.html', '/jenzi-proof.txt']);
  assert.equal(fake.files.get('/jenzi-proof.txt').toString(), reviewed.digest);
  assert.doesNotMatch(fake.files.get('/index.html').toString(), /x-jenzi-preview|localStorage|postMessage/);
  const stale = await agent('shipping.publish', { planId });
  assert.ok(stale.isError);
  assert.match(JSON.stringify(stale), /SHIP_PLAN_STALE/);
  assert.equal((await status(randomUUID())).phase, 'none');
  fake.remote.production = fake.remote.deploymentId;
  fake.proofOverride = 'old deployment';
  assert.equal((await status(planId)).phase, 'probe-failed');
  fake.proofOverride = undefined;
  assert.equal((await status(planId)).live, false, 'Proof without a working app cannot be Live');

  let actions = 0;
  fake.verifyAction = async (url, signal) => {
    const context = await tab.context().browser().newContext({ serviceWorkers: 'block' });
    try {
      assert.deepEqual(await context.cookies(), []);
      await context.route('**/*', route => {
        const req = route.request();
        const dest = new URL(req.url());
        const key = dest.pathname === '/' ? '/index.html' : dest.pathname;
        if (dest.origin !== url || req.headers().authorization || req.headers().cookie || !fake.files.has(key)) return route.abort();
        return route.fulfill({ body: fake.files.get(key), contentType: key.endsWith('.js') ? 'text/javascript' : 'text/html' });
      });
      const fresh = await context.newPage();
      await fresh.goto(url);
      await fresh.getByRole('button', { name: 'Try it' }).click({ timeout: 5000 });
      await fresh.getByRole('button', { name: 'Saved' }).waitFor({ timeout: 5000 });
      signal.throwIfAborted();
      actions++;
      return true;
    } finally { await context.close(); }
  };
  const live = toolOutput(await agent('shipping.publish_status', { requestId: planId }), 'shipping.publish_status');
  assert.equal(live.live, true);
  assert.equal(live.url, reviewed.url);
  assert.equal(actions, 1);
  const record = await journal();
  assert.equal(record.planId, planId);
  assert.equal(record.appId, id);
  assert.equal(record.deploymentId, fake.remote.production);
  const update = await plan();
  assert.equal(update.production, record.deploymentId);
  assert.equal(update.effect, 'update');
  fake.remote.production = 'changed';
  assert.equal((await publish(update.planId)).error.code, 'SHIP_PLAN_STALE');
  assert.equal((await status(planId)).live, false);
  assert.equal(fake.deployments, 1);
  const evidence = JSON.stringify([metadata, uploaded, record, await fx.log(), fake.calls, await section.innerText()]);
  for (const canary of [secret, replacement]) {
    assert.ok(!evidence.includes(canary));
    assert.ok([...fake.files.values()].every(bytes => !bytes.includes(canary)));
  }
  if (process.env.JENZI_TRACE_SQLITE) {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(process.env.JENZI_TRACE_SQLITE, { readOnly: true });
    try {
      const rows = db.prepare("SELECT * FROM tool_calls WHERE app = 'jenzi' AND name LIKE 'shipping.%'").all();
      assert.ok(rows.some(row => row.name === 'shipping.publish' && !row.is_error));
      for (const canary of [secret, replacement]) assert.ok(!JSON.stringify(rows).includes(canary));
    } finally { db.close(); }
  }
});

test('a foreign project and a concurrent name conflict never reach asset upload', timeout, async t => {
  const { fx, fake, scope, plan, publish, save } = await fixture(t);
  await save();
  fake.remote = fake.foreign();
  const response = await fx.request('shipping.publish_plan', scope);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /not verified as owned/);
  fake.remote = undefined;
  fake.race = true;
  const result = await publish((await plan()).planId);
  assert.ok(result.error);
  assert.deepEqual(fake.remote, fake.foreign());
  assert.equal(fake.uploads, 0);
  assert.equal(fake.deployments, 0);
});

test('an Expo web face reconciles a lost create and an unavailable journal without adopting or re-creating the project', timeout, async t => {
  const { fx, id, fake, plan, publish, save, status, history, journal } = await fixture(t, 'expo');
  const saved = await fx.call('workspace.read_source', { id });
  assert.equal(saved.platform, 'expo');
  assert.match(saved.files['mobile/src/App.tsx'], /Mobile-only marker/);
  assert.ok(saved.files['web/src/main.tsx']);
  await save();
  const first = await plan();
  const duplicate = await plan();
  assert.equal(first.revision, saved.revision.revisionId);
  assert.equal(first.digest, duplicate.digest);
  fake.loseCreate = true;
  fake.afterCreate = async () => {
    // Preserve the durable intent but make the path unavailable for the terminal journal write.
    await rename(history, history + '.pending');
    await mkdir(history);
  };
  const failed = await publish(first.planId);
  assert.ok(failed.error);
  assert.equal(fake.creates, 1);
  assert.equal(fake.deployments, 0);
  await rmdir(history);
  await rename(history + '.pending', history);
  assert.equal((await journal()).pending, true);
  assert.equal((await status(first.planId)).phase, 'reconcile');
  assert.equal((await journal()).projectId, fake.remote.projectId);
  assert.equal((await journal()).pending, false);
  const next = await plan();
  assert.equal(next.effect, 'update');
  assert.equal((await publish(next.planId)).result.phase, 'uploaded');
  assert.equal(fake.creates, 1);
  assert.equal(fake.deployments, 1);
  assert.ok(![...fake.files.keys()].some(path => /mobile|package\.json|\.jsx$/.test(path)));
  assert.ok([...fake.files.values()].every(bytes => !bytes.includes('Mobile-only marker')));
  assert.equal(fake.files.get('/jenzi-proof.txt').toString(), next.digest);
});

test('an outstanding review cannot overtake a deployment or send bytes changed during provisioning', timeout, async t => {
  const { fx, fake, change, plan, publish, save, journal } = await fixture(t);
  await save();
  fake.beforeUpload = () => change('Changed while provisioning');
  const stale = await publish((await plan()).planId);
  assert.equal(stale.error.code, 'SHIP_PLAN_STALE');
  assert.equal(fake.creates, 1);
  assert.equal(fake.uploads, 0);
  assert.equal(fake.deployments, 0);
  fake.beforeUpload = undefined;
  const first = await plan();
  const late = await plan();
  assert.equal(first.latestDeployment, null);
  assert.equal((await publish(first.planId)).result.phase, 'uploaded');
  assert.equal(fake.remote.production, null, 'The new deployment is still awaiting promotion');
  assert.equal((await publish(late.planId)).error.code, 'SHIP_PLAN_STALE');
  assert.equal(fake.deployments, 1);
  assert.equal((await journal()).planId, first.planId);
  const update = await plan();
  assert.equal(update.latestDeployment, fake.remote.deploymentId);
  fake.beforeUpload = () => save(1);
  assert.equal((await publish(update.planId)).error.code, 'SHIP_PLAN_STALE');
  assert.equal((await journal()).planId, first.planId, 'A failed update preserved the last proven deployment');
  assert.equal(fake.deployments, 1);
  const retry = await plan();
  const [credential] = await fx.call('secrets.list', {});
  fake.beforeUpload = () => fx.call('secrets.save', { id: credential.id, value: token() });
  assert.equal((await publish(retry.planId)).error.code, 'SHIP_PLAN_STALE');
  assert.equal(fake.deployments, 1, 'Rotating a token in Secrets also invalidates the upload');
});

test('an active token with no Pages read access cannot create a connection or leak provider text', timeout, async t => {
  const { fake, fx, id } = await fixture(t);
  const input = { id, accountId: fake.accountId, project: fake.project, revision: 0 };
  const secret = token();
  const missing = await fx.request('shipping.cloudflare_save', { ...input, token: secret });
  assert.equal(missing.status, 400);
  assert.deepEqual(fake.calls, []);
  await fx.call('secrets.save', { name: 'CLOUDFLARE_API_TOKEN', value: secret });
  await fx.call('settings.local_access.set', { mode: 'locked' });
  const untrusted = await fetch(fx.url + '/api/tools/call', { method: 'POST',
    headers: { origin: fx.url, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ tool: 'shipping.cloudflare_save', input }) });
  assert.equal(untrusted.status, 403);
  assert.deepEqual(fake.calls, []);
  fake.rejectAccount = true;
  const refused = await fx.request('shipping.cloudflare_save', input);
  assert.equal(refused.status, 400);
  const body = await refused.text();
  assert.ok(!body.includes(secret));
  assert.match(body, /Cloudflare project inventory/);
  assert.equal((await fx.call('shipping.cloudflare_connection', { id })).connection, undefined);
  assert.deepEqual(fake.calls.map(path => path.split(' ')[0]), ['GET', 'GET']);
});
