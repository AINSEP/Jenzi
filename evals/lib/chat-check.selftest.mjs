import { createRequire } from 'node:module';
import { prepare } from './checks.mjs';
import { clickRepair } from '../../apps/shell/e2e/fixtures/preview-repair.mjs';
import { bindShellSession } from '../../apps/shell/server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from '../../apps/shell/e2e/action-fixture.mjs';
import { useFixturePorts } from '../../apps/shell/e2e/sandbox-shell.mjs';
import { bounded, pendingPickerRepair, pick, sendTurn, startCheck, watchApprovals } from './chat-check.mjs';
import { exercise } from './run-suite.mjs';
import { edit } from './guidance.mjs';
import { failureStatus } from './report.mjs';
import { openTrace, verifyTrace } from './trace.mjs';

test('the second picker choice reaches the scripted CLI and its own SQLite trace', { timeout: 110_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'jenzi-chat-check-'));
  const path = join(root, 'trace.sqlite');
  const scenario = 'chat-check-selftest';
  const before = { ...process.env };
  for (const key of Object.keys(process.env)) {
    if (/(?:_API_KEY|_AUTH_TOKEN|_OAUTH_TOKEN|_ACCESS_TOKEN|_SECRETS_KEY)$/.test(key)) delete process.env[key];
  }
  delete process.env.JENZI_E2E_REPO_LOCAL;
  Object.assign(process.env, { JENZI_TRACE_SQLITE: path, JENZI_TRACE_SCENARIO: scenario });
  useFixturePorts(t, '5810-5819');
  const fixture = await actionFixture(t, { sandbox: true, probeCodex: true, scratchRoot: root });
  t.after(async () => {
    // Keep Node's live environment object. Replacing it disconnects os.homedir()
    // and subsequent child launches from the next fixture's sandbox overrides.
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
    await rm(root, { recursive: true, force: true });
  });
  const check = await startCheck({ headless: true, onWatchdog: () => console.error('Self-test watchdog expired') });
  let trace;
  try {
    trace = openTrace(path, scenario);
    const page = await check.page();
    await bindShellSession(page.context(), fixture);
    const models = [{ id: 'gpt-6.2-sol', label: 'First' }, { id: 'gpt-6.1-sol', label: 'Second' }];
    const selection = { engine: 'codex', model: models[1].id, models };
    // Only the menu inventory is fixed. Replies must go through the shell and the sandbox CLI.
    await page.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
      ? route.fulfill({ json: [
        // Jenzi starts on this row. Require an actual runtime change before the first model pick.
        { id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok', models: [] },
        { id: 'codex', name: 'Codex', available: true, authStatus: 'ok', reasoningOptions: [{ id: 'low', label: 'Low' }], models },
      ] })
      : route.fallback());
    await page.goto(fixture.url + '/agent-chat');
    const first = { ...selection, model: models[0].id };
    await pick(page, first);
    const initial = await sendTurn({ page, turn: { say: 'Fixture first model' }, selection: first, seconds: 40, trace });
    await pick(page, selection);
    const turn = { say: 'Fixture tool roster selftest' };
    const { runs } = await sendTurn({ page, turn, selection, seconds: 40, trace });
    assert.notEqual(runs[0].model, initial.runs[0].model);
    await page.getByText('Fixture engine replied.', { exact: true }).last().waitFor();
    assert.ok((await fixture.log()).some(row => row.rosterTarget === 'selftest' && row.roster));
    assert.throws(() => verifyTrace(runs, { ...selection, model: models[0].id }), /Trace model/);
    assert.throws(() => verifyTrace(trace.since(trace.mark()).runs, selection), /No AI run/);
    t.diagnostic(JSON.stringify(runs));

    if (process.env.JENZI_AGENT_PLUGINS_DIR) {
      const scripted = steps => ({ say: 'Fixture tool calls ' + Buffer.from(JSON.stringify(steps)).toString('base64url') });
      const item = { seed: 'react', reasoning: 'low', turns: [
        scripted([{ toolId: 'agent_plugin_expo_rn', read: true, input: { skill: 'expo-router' } }]),
        scripted([
          { toolId: 'agent_plugin_how_jenzi_works', read: true, input: {} },
          { toolId: 'agent_plugin_operations', read: true, input: { skill: 'jini-observability-boundaries' } },
          { toolId: 'workspace.write_files', input: { files: [edit] } },
          { toolId: 'workspace.build', input: {} },
        ]),
      ], checks: ['trace', 'react', 'files-changed', 'pinned-guidance', 'preview'] };
      const result = { checked: [], evidence: [], approvals: [] };
      await exercise({ ...fixture, page, item, trace, models, engine: 'codex', seconds: 40, result }).catch(async error => {
        t.diagnostic(JSON.stringify((await fixture.log()).map(row => row.rosterError)));
        throw error;
      });
      assert.deepEqual(result.checked, item.checks);
      t.diagnostic(result.evidence.join(', '));
    }

    const approvals = [];
    const failure = watchApprovals(page, approvals, { allowDownloads: true });
    await page.setContent(`<iframe title="Expo download approval" srcdoc="<button onclick='this.parentNode.textContent=123'>Download once</button>"></iframe>`);
    await Promise.race([failure, page.frameLocator('iframe').getByText('123').waitFor()]);
    assert.deepEqual(approvals, ['Download once']);
  } finally {
    trace?.close();
    await check.close();
  }
});

test('turn deadlines reject stalled work', async () => {
  await assert.rejects(bounded(() => new Promise(() => {}), 10, 'Chat turn'), /Chat turn exceeded/);
});

test('only the known Codex repair launch error is blocked on Jini', () => {
  const repair = { turns: [{ repair: true }] };
  const message = 'unknown configuration field `features.skills`';
  assert.equal(failureStatus(repair, 'codex', message), 'blocked-on-jini');
  assert.equal(failureStatus(repair, 'codex', 'unknown configuration field `features.other`'), 'fail');
  assert.equal(failureStatus({ turns: [{}] }, 'codex', message), 'fail');
});

test('Fix it admits the chosen Codex model even while its picker save is pending', { timeout: 80_000 }, async t => {
  useFixturePorts(t, '5810-5819');
  const fixture = await actionFixture(t, { sandbox: true, probeCodex: true });
  const page = await fixture.page();
  const models = [{ id: 'gpt-6.2-sol', label: 'First' }, { id: 'gpt-6.1-sol', label: 'Second' }];
  await page.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
    ? route.fulfill({ json: [
      { id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok', models: [] },
      { id: 'codex', name: 'Codex', available: true, authStatus: 'ok', models },
    ] }) : route.fallback());
  await prepare({ ...fixture, page }, 'broken');
  const selection = { engine: 'codex', model: models[1].id, models };
  const { input, delayedModel } = await pendingPickerRepair(page, selection, async () => ({ input: await clickRepair(page) }));
  assert.equal(delayedModel, models[1].id);
  assert.equal(input.selection.agentId, 'codex');
  assert.equal(input.selection.model, models[1].id);
});

test('a slow successful browser shutdown warns and drains pages before the server', async t => {
  const { chromium } = createRequire(new URL('../../apps/shell/package.json', import.meta.url))('playwright');
  const order = [];
  const child = { exitCode: null, kill: () => order.push('kill') };
  const context = { pages: () => [{ close: async () => order.push('page') }], close: async () => order.push('context') };
  const started = Promise.withResolvers();
  const closed = Promise.withResolvers();
  t.mock.method(chromium, 'launchServer', async () => ({
    wsEndpoint: () => '', process: () => child,
    async close() { order.push('server'); started.resolve(); await closed.promise; child.exitCode = 0; },
  }));
  t.mock.method(chromium, 'connect', async () => ({ contexts: () => [context], close: async () => order.push('browser') }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const warnings = [];
  const check = await startCheck({ headless: true, onWarning: message => warnings.push(message) });
  const pending = check.close();
  await started.promise;
  t.mock.timers.tick(6000);
  closed.resolve();
  await pending;
  assert.deepEqual(order, ['page', 'context', 'browser', 'server']);
  assert.match(warnings.join(' '), /shutdown.*5s/i);
});

test('teardown releases the page lease before stopping the shell and keeps independent cleanup failures', async () => {
  const { teardownCase } = await import('./run-suite.mjs');
  const order = [];
  const errors = await teardownCase({
    check: { async close() { order.push('page'); throw new Error('page failed'); } },
    shell: { async close() { order.push('shell'); } },
    async removeScratch() { order.push('scratch'); throw new Error('profile failed'); },
  });
  assert.deepEqual(order, ['page', 'shell', 'scratch']);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /page failed/);
  assert.match(errors[1], /profile failed/);
});

test('the app journeys cover each platform and each saved repair face, with real evidence gates', async () => {
  const { readFile } = await import('node:fs/promises');
  const load = async name => JSON.parse(await readFile(new URL('../scenarios/' + name + '.json', import.meta.url), 'utf8')).cases;
  const creation = await load('create-and-edit');
  assert.deepEqual(creation.map(c => c.checks.find(k => ['react', 'expo', 'linked'].includes(k))), ['react', 'expo', 'linked']);
  for (const item of creation) {
    assert.equal(item.turns.length, 2);
    for (const check of ['turn-history', 'created-filled-landed', 'app-chat-edit', 'scoped-tools-only']) assert.ok(item.checks.includes(check));
  }
  const fixes = await load('repair-faces');
  assert.deepEqual(fixes.map(c => c.seed), ['broken-react-runtime', 'broken-linked-web', 'broken-expo-mobile']);
  for (const item of fixes) {
    assert.ok(item.turns[0].repair && item.checks.includes('repair-once'));
    assert.equal(failureStatus(item, 'codex', 'unknown configuration field `features.skills`'), 'blocked-on-jini');
  }
  const { requireScopedTurn, requireHandset } = await import('./journey.mjs');
  const trace = names => ({ runs: [{ tools: names.map(name => ({ name, is_error: 0 })) }], events: [] });
  const valid = ['apps.create', 'workspace.write_files', 'workspace.build', 'apps.open'];
  requireScopedTurn(trace(valid), true);
  assert.throws(() => requireScopedTurn(trace([...valid, 'Bash']), true), /native/i);
  assert.throws(() => requireScopedTurn(trace(valid.slice(1)), true), /apps.create/);
  const result = { evidence: [], unverified: [] };
  await requireHandset({ result, appId: 'fixture', revision: 'v2', device: 'iPhone', action: 'save note', interactive: false });
  assert.match(result.unverified[0], /iPhone.*v2/);
});

test('scripted Codex creates, actually lands, then edits the same app with two recorded revisions', { timeout: 120000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'jenzi-journey-'));
  const path = join(root, 'trace.sqlite');
  const scenario = 'scripted-journey';
  useFixturePorts(t, '5810-5819');
  const previous = { JENZI_TRACE_SQLITE: process.env.JENZI_TRACE_SQLITE, JENZI_TRACE_SCENARIO: process.env.JENZI_TRACE_SCENARIO };
  Object.assign(process.env, { JENZI_TRACE_SQLITE: path, JENZI_TRACE_SCENARIO: scenario });
  const fixture = await actionFixture(t, { sandbox: true, probeCodex: true, scratchRoot: root });
  const trace = openTrace(path, scenario);
  t.after(async () => {
    trace.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  });
  const models = [{ id: 'gpt-6.2-sol', label: 'Fixture' }, { id: 'gpt-6.1-sol', label: 'Second' }];
  const page = await fixture.page('/agent-chat', { waitUntil: 'commit' });
  await page.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
    ? route.fulfill({ json: [{ id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok', models: [] }, { id: 'codex', name: 'Codex', available: true, authStatus: 'ok', models }] }) : route.fallback());
  const scripted = steps => ({ say: 'Fixture tool calls ' + Buffer.from(JSON.stringify(steps)).toString('base64url') });
  const steps = title => [
    { toolId: 'workspace.read', input: {}, read: true },
    { toolId: 'workspace.write_files', input: { files: [{ path: 'web/src/main.jsx', content:
      `const root = document.getElementById('root'); root.innerHTML = '<h1 style="color:#663399">${title}</h1><input/><button>Add</button><output></output>'; root.querySelector('button').onclick = () => root.querySelector('output').textContent = root.querySelector('input').value;` }] } },
    { toolId: 'workspace.build', input: {} },
    { toolId: 'apps.open', input: { tab: 'Preview' } },
  ];
  const item = { turns: [
    scripted([{ toolId: 'apps.create', input: { name: 'Pantry Notes', platform: 'react' } }, ...steps('Pantry Notes')]),
    scripted(steps('Evening Pantry')),
  ], checks: ['trace', 'react', 'created-filled-landed', 'turn-history', 'preview', 'add-item', 'app-chat-edit', 'scoped-tools-only'] };
  const result = { evidence: [], checked: [], approvals: [] };
  await exercise({ ...fixture, page, item, trace, models, engine: 'codex', seconds: 45, result });
  assert.deepEqual(result.checked, item.checks);
});

for (const [seed, path] of [['broken-react-runtime', 'web/src/main.jsx'], ['broken-linked-web', 'web/src/App.tsx']]) {
  test('saved repair seeds recover through the real action · ' + seed, { timeout: 95000 }, async t => {
    const { scriptReactRepair, repairAction } = await import('../../apps/shell/e2e/fixtures/preview-repair.mjs');
    const { checkCase } = await import('./checks.mjs');
    useFixturePorts(t, '5810-5819');
    const fixture = await actionFixture(t, { sandbox: true, previewListeners: true, selectFixtureModel: 'claude-sonnet-4-5' });
    const page = await fixture.page();
    const context = { ...fixture, page, result: { evidence: [], checked: [] } };
    const before = await prepare(context, seed);
    await repairAction(page).waitFor({ timeout: 5000 });
    const content = before.files[path].replace(/throw new Error.*|}\s*$/g, '');
    await scriptReactRepair(fixture, before.id, path, content);
    const input = await clickRepair(page);
    const runs = [{ tools: [{ name: 'workspace.write_files', is_error: 0 }] }];
    const checks = ['repair-once', 'files-changed', 'preview', ...(seed === 'broken-react-runtime'
      ? ['runtime-recovered'] : ['repaired-heading', 'other-face-preserved'])];
    await checkCase({ ...context, item: { turns: [{ repair: true }], checks }, before, turns: [{ input, runs }] });
    assert.deepEqual(context.result.checked, checks);
  });
}

test('phone checkpoint waits for owner Start and the requested revision, including after a stale QR', async t => {
  const { checkedPanel } = await import('./checks.mjs');
  const check = await startCheck({ headless: true, onWatchdog: () => {} });
  t.after(() => check.close());
  const page = await check.page();
  await page.setContent(`<section aria-label="Real phone preview"><h2>Preview</h2>
    <button onclick="this.parentElement.dataset.checkedRevision='one';this.remove()">Start phone preview</button>
    </section>`);
  await checkedPanel(page, 'one', { prompted: true });
  await page.locator('section').evaluate(panel => {
    panel.innerHTML = '<h2>Preview</h2><button onclick="this.parentElement.dataset.checkedRevision=\'two\';this.remove()">Restart phone preview</button>';
  });
  await checkedPanel(page, 'two', { restart: true });
  assert.equal(await page.locator('section').getAttribute('data-checked-revision'), 'two');
  await assert.rejects(checkedPanel(page, 'two', { prompted: true }), /owner/i);
});

test('phone repair seed keeps the checked snapshot, repairs once and restarts from saved source', { timeout: 100000 }, async t => {
  const { fakeExpoInstall } = await import('../../apps/shell/e2e/fake-expo-install.mjs');
  const { expoDependencies } = await import('../../apps/shell/server/starter.ts');
  const { scriptReactRepair } = await import('../../apps/shell/e2e/fixtures/preview-repair.mjs');
  const { mobileSource } = await import('./repair-checks.mjs');
  const { checkCase } = await import('./checks.mjs');
  useFixturePorts(t, '5830-5839');
  const fixture = await actionFixture(t, { sandbox: true, previewListeners: true, selectFixtureModel: 'claude-sonnet-4-5' });
  const cli = `
    const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
    const source = require('node:fs').readFileSync('src/App.tsx', 'utf8');
    require('node:http').createServer((req, res) => {
      if (req.url === '/') return res.end(JSON.stringify({launchAsset:{url:'http://127.0.0.1:'+port+'/index.bundle'}}));
      if (req.url === '/index.bundle') {
        if (source.endsWith('}\\n}')) { res.statusCode = 500; return res.end('Unexpected brace in mobile/src/App.tsx'); }
        return res.end(source);
      }
      res.end('packager-status:running');
    }).listen(port, '127.0.0.1', () => console.log('Waiting on http'));`;
  await fakeExpoInstall(join(fixture.profile, 'expo', 'sdk-' + expoDependencies.expo), { cli });
  const page = await fixture.page();
  const context = { ...fixture, page, result: { checked: [], evidence: [], approvals: [] } };
  const before = await prepare(context, 'broken-expo-mobile');
  await scriptReactRepair(fixture, before.id, 'mobile/src/App.tsx', mobileSource + '\n// repaired');
  const input = await clickRepair(page);
  const runs = [{ tools: [{ name: 'workspace.write_files', is_error: 0 }] }];
  const checks = ['repair-once', 'files-changed', 'phone-recovered'];
  await checkCase({ ...context, item: { turns: [{ repair: true }], checks }, before, turns: [{ input, runs }] });
  assert.deepEqual(context.result.checked, checks);
});

test('history verification leaves a cold SDK download and first phone session uninterrupted', async () => {
  const { verifyHistory } = await import('./journey.mjs');
  let reloads = 0;
  const page = { reload: async () => { reloads++; }, getByRole: () => ({ waitFor: async () => {} }) };
  for (const platform of ['expo', 'linked']) {
    const snapshots = [{ id: 'app', platform, turnId: 'creation' }];
    const call = async () => snapshots.toReversed();
    await verifyHistory({ page, call }, snapshots);
    assert.equal(reloads, 0);
    snapshots.push({ id: 'app', platform, turnId: 'edit' });
    await verifyHistory({ page, call }, snapshots);
    assert.equal(reloads, 1);
    await assert.rejects(verifyHistory({ page, call: async () => snapshots.slice(1) }, snapshots), /history/i);
    reloads = 0;
  }
});
