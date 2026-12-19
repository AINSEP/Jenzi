import { createRequire } from 'node:module';
import { checkedPanel, prepare, sanitizePhoneDiagnostic } from './checks.mjs';
import { clickRepair } from '../../apps/shell/e2e/fixtures/preview-repair.mjs';
import { bindShellSession } from '../../apps/shell/server/browser-session.mjs';
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { actionFixture } from '../../apps/shell/e2e/action-fixture.mjs';
import { useFixturePorts } from '../../apps/shell/e2e/sandbox-shell.mjs';
import { bounded, pendingPickerRepair, pick, selectionPersisted, sendTurn, startCheck, watchApprovals } from './chat-check.mjs';
import { exercise } from './run-suite.mjs';
import { edit } from './guidance.mjs';
import { failureStatus, report } from './report.mjs';
import { boundSessionId, containedReceiptDatabase, findReceiptDatabase, projectReceiptRows, readOpenCodeReceipt,
  sessionIdFromEvents, verifyReceiptRows } from './opencode-receipt.mjs';
import { canonicalLeaseApp, parseLockInfo, verifyCanonicalLease } from './subq-lock.mjs';
import { nativeJoinOutcome, watchdogDisposition } from '../../features/chat/src/server/native-cleanup.ts';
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
    const agents = [{ id: 'codex', available: true, reasoningOptions: [{ id: 'low', label: 'Low' }], models }];
    await exercise({ ...fixture, page, item, trace, agents, engine: 'codex', seconds: 40, result }).catch(async error => {
      t.diagnostic(JSON.stringify((await fixture.log()).map(row => row.rosterError)));
      throw error;
    });
    assert.deepEqual(result.checked, item.checks);
    t.diagnostic(result.evidence.join(', '));

    const approvals = [];
    const failure = watchApprovals(page, approvals, { allowDownloads: true });
    await page.setContent(`<iframe title="Confirm action" srcdoc="<p>Download this React Preview package?</p><button onclick='this.parentNode.textContent=123'>Download once</button>"></iframe>`);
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
  const agents = [{ id: 'codex', available: true, models }];
  await exercise({ ...fixture, page, item, trace, agents, engine: 'codex', seconds: 45, result });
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
  const installer = new URL('../../apps/shell/e2e/fake-expo-install.mjs', import.meta.url);
  const { scriptReactRepair } = await import('../../apps/shell/e2e/fixtures/preview-repair.mjs');
  const { mobileSource } = await import('./repair-checks.mjs');
  const { checkCase } = await import('./checks.mjs');
  useFixturePorts(t, '5830-5839');
  const fixture = await actionFixture(t, { sandbox: true, previewListeners: true, selectFixtureModel: 'claude-sonnet-4-5' });
  const cli = `
    const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
    require('node:http').createServer((req, res) => {
      if (req.url === '/') return res.end(JSON.stringify({launchAsset:{url:'http://127.0.0.1:'+port+'/index.bundle'}}));
      if (new URL(req.url, 'http://127.0.0.1').pathname === '/index.bundle') {
        const source = require('node:fs').readFileSync('src/App.tsx', 'utf8');
        if (source.endsWith('}\\n}')) { res.statusCode = 500; return res.end('Unexpected brace in mobile/src/App.tsx'); }
        return res.end(source);
      }
      res.end('packager-status:running');
    }).listen(port, '127.0.0.1', () => console.log('Waiting on http'));`;
  // Exercise the actual cold SDK card and response without ever contacting npm.
  await writeFile(join(fixture.scratch, 'bin', 'npm'), `#!${process.execPath}
    import { fakeExpoInstall } from '${installer.href}';
    await fakeExpoInstall(process.cwd(), { cli: ${JSON.stringify(cli)} });
  `, { mode: 0o700 });
  const page = await fixture.page();
  const context = { ...fixture, page, item: { checks: ['ios-bundle'] }, result: { checked: [], evidence: [], approvals: [] } };
  const before = await prepare(context, 'broken-expo-mobile');
  assert.deepEqual(context.result.approvals, ['Download once']);
  assert.ok(context.result.evidence.includes('Expo SDK · workspace.expo_answer HTTP 200'));
  await scriptReactRepair(fixture, before.id, 'mobile/src/App.tsx', mobileSource + '\n// repaired');
  const input = await clickRepair(page);
  const runs = [{ tools: [{ name: 'workspace.write_files', is_error: 0 }] }];
  const checks = ['repair-once', 'files-changed', 'phone-recovered'];
  await checkCase({ ...context, item: { turns: [{ repair: true }], checks }, before, turns: [{ input, runs }] });
  assert.deepEqual(context.result.checked, checks);
});

test('OpenCode admission is isolated to the exact eval profile and exact model', async t => {
  const { admittedEngineIds, assertEngineSelectionAdmitted, configuredEnvForAgent, opencodeChildEnv } =
    await import('../../features/chat/src/server/engine-admission.ts');
  const ids = ['claude', 'codex', 'antigravity', 'opencode'];
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-eval-'));
  const profile = join(scratch, 'profile');
  const normal = await mkdtemp(join(tmpdir(), 'jenzi-normal-'));
  t.after(() => Promise.all([rm(scratch, { recursive: true, force: true }), rm(normal, { recursive: true, force: true })]));
  for (const root of [profile, normal]) {
    await mkdir(join(root, 'opencode-data'), { recursive: true });
    await mkdir(join(root, 'opencode-config'));
  }
  const envFor = root => ({ JENZI_EVAL_PROFILE_ROOT: root, JENZI_EVAL_OPENCODE_DATA: join(root, 'opencode-data'),
    JENZI_EVAL_OPENCODE_CONFIG: join(root, 'opencode-config') });
  const env = envFor(profile);
  const admission = { profile, env };
  assert.deepEqual(admittedEngineIds(ids, admission), ids);
  const nested = join(profile, 'ordinary');
  await Promise.all(['opencode-data', 'opencode-config'].map(name => mkdir(join(nested, name), { recursive: true })));
  assert.deepEqual(admittedEngineIds(ids, { profile: nested, env: envFor(nested) }), ids.slice(0, -1));
  assert.deepEqual(admittedEngineIds(ids, { profile, env: { ...env, JENZI_EVAL_PROFILE_ROOT: normal } }), ids.slice(0, -1));
  // Matching roots inside a normal (non-disposable) profile are still refused.
  assert.deepEqual(admittedEngineIds(ids, { profile: normal, env: envFor(normal) }), ['claude', 'codex', 'antigravity']);
  assert.deepEqual(admittedEngineIds(ids, { profile, env: { ...env, JENZI_EVAL_OPENCODE_DATA: join(normal, 'opencode-data') } }),
    ['claude', 'codex', 'antigravity']);
  assert.deepEqual(admittedEngineIds(ids, { profile: join(profile, 'missing'), env }), ['claude', 'codex', 'antigravity']);
  assert.deepEqual(admittedEngineIds(ids, { profile, env: {} }), ['claude', 'codex', 'antigravity']);
  assert.throws(() => assertEngineSelectionAdmitted({ agentId: 'opencode', model: 'subq/subq-savant-1.4' },
    { profile, env: {} }), /isolated eval profile/);
  assert.throws(() => assertEngineSelectionAdmitted({ agentId: 'opencode' }, admission), /exact model/);
  assert.doesNotThrow(() => assertEngineSelectionAdmitted({ agentId: 'opencode' }, { ...admission, requireModel: false }));
  // A draft may carry another default; a run never may.
  assert.doesNotThrow(() => assertEngineSelectionAdmitted({ agentId: 'opencode', model: 'subq/other' },
    { ...admission, requireModel: false }));
  assert.throws(() => assertEngineSelectionAdmitted({ agentId: 'opencode', model: 'subq/other' }, admission), /exact model/);
  assert.throws(() => assertEngineSelectionAdmitted({ agentId: 'opencode', model: 'subq/subq-savant-1.4', reasoning: 'high' },
    admission), /effort switching/);
  assert.doesNotThrow(() => assertEngineSelectionAdmitted({ agentId: 'opencode', model: 'subq/subq-savant-1.4' }, admission));
  assert.doesNotThrow(() => assertEngineSelectionAdmitted({ agentId: 'codex', model: 'gpt-6.2-sol' }, admission));
  // Isolated discovery env goes only to OpenCode, and carries no credential.
  assert.equal(configuredEnvForAgent('opencode', env).XDG_DATA_HOME, join(profile, 'opencode-data'));
  assert.deepEqual(configuredEnvForAgent('codex', env), {});
  // The SubQ key is merged only into the OpenCode child, and the base env is untouched.
  const generated = JSON.stringify({ mcp: { jini: { type: 'remote' } }, instructions: ['generated'] });
  const base = { PATH: '/bin', SUBQ_API_KEY: 'base-value', OPENCODE_CONFIG_CONTENT: generated };
  const child = opencodeChildEnv(base, 'child-value', env);
  assert.equal(child.SUBQ_API_KEY, 'child-value');
  assert.equal(child.XDG_CONFIG_HOME, join(profile, 'opencode-config'));
  assert.equal(child.PATH, '/bin');
  // The host's generated bridge/instruction config is preserved, not replaced.
  assert.equal(child.OPENCODE_CONFIG_CONTENT, generated);
  assert.equal(base.SUBQ_API_KEY, 'base-value');
  assert.equal('SUBQ_API_KEY' in opencodeChildEnv({ PATH: '/bin' }, undefined, env), false);
});

test('OpenCode plan binding accepts only the checked-in one-turn react-todo case', async () => {
  const { assertOpenCodePlan } = await import('./opencode-plan.js');
  const { readFile } = await import('node:fs/promises');
  const plan = JSON.parse(await readFile(new URL('../scenarios/web-react.json', import.meta.url)));
  const approved = { ...plan, scenario: 'web-react' };
  const [item] = approved.cases;
  const rejects = change => assert.throws(() => assertOpenCodePlan({ ...approved, ...change }), /OPEN_CODE_PLAN_CONTENT/);
  assert.doesNotThrow(() => assertOpenCodePlan(approved));
  rejects({ scenario: 'other' });
  rejects({ cases: [item, { ...item, id: 'other' }] });
  rejects({ cases: [{ ...item, id: 'other' }] });
  rejects({ cases: [{ ...item, turns: [...item.turns, ...item.turns] }] });
  rejects({ cases: [{ ...item, turns: [{ say: 'Unreviewed test text' }] }] });
  rejects({ cases: [{ ...item, checks: [] }] });
  rejects({ budget: { ...plan.budget, opencode: 1 } });
  rejects({ extra: true });
});

test('OpenCode never falls back to another inventory default', async () => {
  const { preferredOption } = await import('./run-suite.mjs');
  assert.equal(preferredOption('opencode', [{ id: 'subq/other' }, { id: 'subq/subq-savant-1.4' }]).id,
    'subq/subq-savant-1.4');
  assert.equal(preferredOption('opencode', [{ id: 'subq/other' }]), undefined);
  assert.equal(preferredOption('codex', [{ id: 'x' }, { id: 'gpt-6.2-sol' }]).id, 'gpt-6.2-sol');
  assert.equal(preferredOption('codex', [{ id: 'x' }]).id, 'x');
});

test('live plans bind Claude effort and Antigravity model variants before any turn', async () => {
  const { planSelections } = await import('./engine-plan.mjs');
  const plan = (engine, agent, turns = [{}]) => planSelections({ engine,
    agents: [{ id: engine, available: true, authStatus: 'ok', ...agent }], item: { turns } });
  const claude = { models: [{ id: 'sonnet' }, { id: 'claude-opus-5-5' }, { id: 'claude-sonnet-5-5' }],
    reasoningOptions: [{ id: 'low' }, { id: 'medium' }] };
  const [sonnet] = plan('claude', claude);
  assert.equal(sonnet.model, 'claude-sonnet-5-5');
  assert.equal(sonnet.reasoning, 'medium');
  assert.throws(() => plan('claude', { ...claude, reasoningOptions: [{ id: 'low' }] }), /medium/);
  assert.throws(() => plan('claude', { ...claude, authStatus: 'missing' }), /Sign in/);
  assert.throws(() => plan('claude', { ...claude, models: [{ id: 'claude-opus-5-5' }] }), /claude-sonnet-5-5/);
  const agy = { models: [{ id: 'low-id', label: 'Gemini 4 Neon (Low)' }, { id: 'native-id', label: 'Gemini 4 Neon (High)' }],
    reasoningInModelId: { levels: [] } };
  const [neon] = plan('antigravity', agy);
  assert.equal(neon.model, 'native-id');
  assert.equal(neon.reasoning, undefined);
  assert.throws(() => plan('antigravity', { models: [{ id: 'other', label: 'Gemini 4 Argon High' }] }), /Neon/);
  assert.throws(() => plan('antigravity', { models: [...agy.models, { id: 'dup', label: '4 Neon High' }] }), /ambiguous/i);
  const byId = requestedModel => planSelections({ engine: 'antigravity', requestedModel, item: { turns: [{}] },
    agents: [{ id: 'antigravity', available: true, ...agy }] });
  assert.equal(byId('low-id')[0].model, 'low-id');
  assert.throws(() => byId('absent'), /absent/);
  const turns = [{ model: 'first' }, { model: 'second' }];
  for (const [engine, agent] of [['claude', claude], ['antigravity', agy]]) {
    const picks = plan(engine, agent, turns);
    assert.equal(new Set(picks.map(choice => choice.model)).size, 2);
    assert.throws(() => plan(engine, { ...agent, models: [agent.models.at(-1)] }, turns), /second/);
  }
});

test('a durable picker receipt requires local mode, exact runtime, model and requested effort', () => {
  const choice = { engine: 'claude', model: 'claude-sonnet-5-5', reasoning: 'medium' };
  const localCli = { agentId: choice.engine, modelByAgentId: { claude: choice.model }, reasoningByAgentId: { claude: 'medium' } };
  const saved = { mode: 'local-cli', localCli };
  assert.ok(selectionPersisted(saved, choice));
  assert.equal(selectionPersisted({ ...saved, mode: 'byok' }, choice), false);
  assert.equal(selectionPersisted(saved, { ...choice, engine: 'codex' }), false);
  assert.equal(selectionPersisted(saved, { ...choice, model: 'sonnet' }), false);
  assert.equal(selectionPersisted(saved, { ...choice, reasoning: 'high' }), false);
  assert.equal(selectionPersisted({ ...saved, localCli: { ...localCli, reasoningByAgentId: {} } }, choice), false);
});

test('the native OpenCode receipt binds one session, one user parent, interval and exact model', async t => {
  const interval = { start: 5_000, end: 10_000 };
  const session = 'ses_one';
  const user = { sessionId: session, id: 'u1', role: 'user', parentId: null, providerId: null, modelId: null,
    createdAt: 6_000, completedAt: null, outputTokens: null, finish: null, hasError: 0 };
  const assistant = (over = {}) => ({ sessionId: session, id: 'a1', role: 'assistant', parentId: 'u1',
    providerId: 'subq', modelId: 'subq-savant-1.4', createdAt: 6_100, completedAt: 6_200, outputTokens: 12,
    finish: 'stop', hasError: 0, ...over });
  const tool = (over = {}) => assistant({ id: 'a0', createdAt: 6_000, completedAt: 6_050, outputTokens: 0,
    finish: 'tool-calls', ...over });
  const base = { nativeSessionId: session, runInterval: interval, shutdownConfirmed: true };
  assert.deepEqual(verifyReceiptRows({ rows: [user, assistant()], ...base }),
    { assistants: 1, linkedUserMessages: 1, userParents: 1, observedOutput: 1, provider: 'subq', model: 'subq-savant-1.4', pass: true });
  assert.throws(() => verifyReceiptRows({ rows: [user, assistant()], ...base, shutdownConfirmed: false }),
    /unproven_shutdown/);
  assert.throws(() => verifyReceiptRows({ rows: [user, assistant()], ...base, nativeSessionId: '' }),
    /missing_native_session_id/);
  // A loose or suffix-derived ID is not an exact isolated session.
  assert.throws(() => verifyReceiptRows({ rows: [user, assistant()], ...base, nativeSessionId: 'loose-id' }),
    /missing_native_session_id/);
  assert.throws(() => verifyReceiptRows({ rows: [assistant()], ...base }), /unlinked_parent/);
  // Two different user parents are ambiguous even when each assistant is linked.
  assert.throws(() => verifyReceiptRows({ rows: [user, { ...user, id: 'u2' }, assistant(), assistant({ id: 'a2', parentId: 'u2' })],
    ...base }), /ambiguous_user_parent/);
  assert.throws(() => verifyReceiptRows({ rows: [user, assistant({ modelId: 'other' })], ...base }),
    /model_identity_mismatch/);
  await t.test('receipt diagnostics classify unexpected model identity', async t => {
    const marker = 'fixture-private-model';
    const dir = await mkdtemp(join(tmpdir(), 'jenzi-receipt-report-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const log = t.mock.method(console, 'log', () => {});
    const stderr = t.mock.method(console, 'error', () => {});
    assert.throws(() => verifyReceiptRows({ rows: [user, assistant({ providerId: marker, modelId: marker })], ...base }),
      error => {
        assert.equal(error.code, 'model_identity_mismatch');
        const result = { id: 'fixture', status: 'fail', ms: 0, runs: [], warnings: [], incidents: [],
          error: error.message, receiptError: error.message, evidence: ['Model receipt · ' + error.code] };
        report(dir, { scenario: 'fixture', engine: 'opencode', trace: 'fixture', cases: [result] }, result);
        return true;
      });
    const outputs = [await readFile(join(dir, 'result.json'), 'utf8'), await readFile(join(dir, 'report.md'), 'utf8'),
      ...[log, stderr].map(fn => fn.mock.calls.flatMap(call => call.arguments).join(' '))];
    for (const output of outputs) {
      assert.doesNotMatch(output, /fixture-private-model/);
      assert.match(output, /model_identity_mismatch/);
    }
  });
  assert.throws(() => verifyReceiptRows({ rows: [user, assistant({ providerId: null })], ...base }),
    /model_identity_mismatch/);
  assert.throws(() => verifyReceiptRows({ rows: [user, assistant({ outputTokens: 0 })], ...base }), /zero_positive_output/);
  assert.throws(() => verifyReceiptRows({ rows: [{ ...user, createdAt: 200_000 }, assistant()], ...base }),
    /parent_outside_run_interval/);
  assert.throws(() => verifyReceiptRows({ rows: [user, assistant()], ...base, nativeSessionId: 'ses_other' }),
    /zero_assistant_rows/);
  assert.throws(() => verifyReceiptRows({ rows: [user, assistant()], ...base, runInterval: {} }), /missing_run_interval/);
  // A stored seconds timestamp is normalized, not rejected.
  const epoch = 1_700_000_000_000;
  assert.doesNotThrow(() => verifyReceiptRows({ rows: [{ ...user, createdAt: epoch / 1000 + 5 },
    assistant({ createdAt: epoch / 1000 + 6, completedAt: epoch / 1000 + 7 })],
  nativeSessionId: session, shutdownConfirmed: true, runInterval: { start: epoch, end: epoch + 10_000 } }));
  // The chain is order-independent but needs exactly one completed stop.
  assert.deepEqual(verifyReceiptRows({ rows: [assistant(), user, tool()], ...base }),
    { assistants: 2, linkedUserMessages: 2, userParents: 1, observedOutput: 1, provider: 'subq', model: 'subq-savant-1.4', pass: true });
  const validControls = [
    ['seconds resolution chain', [{ ...user, createdAt: epoch / 1000 + 5 },
      tool({ createdAt: epoch / 1000 + 6, completedAt: epoch / 1000 + 6.5 }),
      assistant({ createdAt: epoch / 1000 + 7, completedAt: epoch / 1000 + 8 })],
    { start: epoch, end: epoch + 10_000 }],
    ['fractional completion', [user, assistant({ completedAt: 6_200.5 })], interval],
  ];
  for (const [name, rows, runInterval] of validControls) {
    assert.doesNotThrow(() => verifyReceiptRows({ rows, nativeSessionId: session, runInterval, shutdownConfirmed: true }), name);
  }
  const invalidChains = [
    ['tool only', [user, tool()], /missing_terminal_stop/],
    ['incomplete stop', [user, assistant({ completedAt: undefined })], /incomplete_message/],
    ['unknown finish', [user, assistant({ finish: 'unknown' })], /incomplete_message/],
    ['error flag', [user, assistant({ hasError: 1 })], /message_error/],
    ['duplicate distinct stop', [user, assistant(), assistant({ id: 'a2', createdAt: 6_050, completedAt: 6_060 })],
      /ambiguous_terminal_stop/],
    ['out of interval', [user, assistant({ createdAt: 200_000, completedAt: 200_100 })], /message_outside_run_interval/],
    ['reversed times', [user, assistant({ completedAt: 6_000 })], /invalid_message_time/],
    ['tool creation tie', [user, assistant(), tool({ createdAt: 6_100, completedAt: 6_150 })], /work_after_terminal/],
    ['tool completion tie', [user, assistant(), tool({ createdAt: 6_000, completedAt: 6_100 })], /work_after_terminal/],
    ['malformed tool metric', [user, tool({ completedAt: 'malformed' }), assistant()], /invalid_message_time/],
    ['malformed stop metric', [user, assistant({ outputTokens: 'malformed' })], /invalid_output_tokens/],
    ['positive tool then zero stop', [user, tool({ outputTokens: 5 }), assistant({ outputTokens: 0 })],
      /zero_positive_output/],
    ['duplicate message id', [user, assistant(), assistant()], /duplicate_message_id/],
    ['extra user', [user, { ...user, id: 'u2' }, assistant()], /ambiguous_user_parent/],
    ['invalid creation time', [user, assistant({ createdAt: 'not-a-time' })], /invalid_message_time/],
  ];
  for (const [name, rows, error] of invalidChains) {
    assert.throws(() => verifyReceiptRows({ rows, ...base }), error, name);
  }
  // Another session's mismatched rows neither satisfy nor poison the exact session.
  assert.doesNotThrow(() => verifyReceiptRows({ rows: [user, assistant(),
    { ...user, sessionId: 'ses_two', id: 'u2' }, assistant({ sessionId: 'ses_two', id: 'a2', parentId: 'u2', modelId: 'other' })],
    ...base }));
  assert.equal(sessionIdFromEvents([{ kind: 'text', data: { kind: 'text', text: 'sessionId fake' } }]), undefined);
  assert.equal(sessionIdFromEvents([{ kind: 'end', data: { sessionId: 'loose-id' } }]), undefined);
  assert.equal(sessionIdFromEvents([{ kind: 'end', data: { sessionId: 'ses_native' } }]), 'ses_native');
});

test('the OpenCode receipt projects only allowlisted JSON metadata and fails closed on schema drift', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)');
  const insert = db.prepare('INSERT INTO message VALUES (?,?,?,?,?)');
  insert.run('u1', 'ses_one', 5_000, 5_000, JSON.stringify({ role: 'user' }));
  insert.run('a1', 'ses_one', 5_100, 5_100, JSON.stringify({ role: 'assistant', parentID: 'u1', providerID: 'subq',
    modelID: 'subq-savant-1.4', time: { created: 5_100, completed: 5_200 }, tokens: { output: 12 }, finish: 'stop',
    content: 'SECRET TRANSCRIPT' }));
  const rows = projectReceiptRows(db, 'ses_one');
  assert.equal(rows.length, 2);
  assert.deepEqual(Object.keys(rows[0]).sort(),
    ['completedAt', 'createdAt', 'finish', 'hasError', 'id', 'modelId', 'outputTokens', 'parentId', 'providerId', 'role', 'sessionId']);
  assert.equal(JSON.stringify(rows).includes('SECRET TRANSCRIPT'), false);
  // Missing paths stay absent; nothing is invented for them.
  const userRow = rows.find(row => row.id === 'u1');
  assert.deepEqual([userRow.completedAt, userRow.outputTokens, userRow.finish, userRow.hasError], [null, null, null, 0]);
  // Errors, arbitrary finish values and malformed metadata become fixed tags.
  insert.run('a2', 'ses_one', 5_300, 5_300, JSON.stringify({ role: 'assistant', parentID: 'u1', providerID: 'subq',
    modelID: 'subq-savant-1.4', time: { completed: 'SECRET TIME' }, tokens: { output: 'SECRET TOKENS' },
    finish: 'SECRET FINISH', error: { name: 'SecretError', data: 'SECRET ERROR' } }));
  insert.run('a3', 'ses_one', 5_400, 5_400, JSON.stringify({ role: 'assistant', parentID: 'u1', providerID: 'subq',
    modelID: 'subq-savant-1.4', time: { completed: 5_500.5 }, tokens: { output: 3 }, finish: 'stop', error: null }));
  const projected = projectReceiptRows(db, 'ses_one');
  const hostile = projected.find(row => row.id === 'a2');
  assert.deepEqual({ ...hostile }, { id: 'a2', sessionId: 'ses_one', createdAt: 5_300, role: 'assistant', parentId: 'u1',
    providerId: 'subq', modelId: 'subq-savant-1.4', completedAt: 'malformed', outputTokens: 'malformed', finish: 'unknown', hasError: 1 });
  assert.equal(JSON.stringify(hostile).includes('SECRET'), false);
  // An explicit null error is still present, and a fractional completion is numeric.
  const nullError = projected.find(row => row.id === 'a3');
  assert.deepEqual({ ...nullError }, { id: 'a3', sessionId: 'ses_one', createdAt: 5_400, role: 'assistant', parentId: 'u1',
    providerId: 'subq', modelId: 'subq-savant-1.4', completedAt: 5_500.5, outputTokens: 3, finish: 'stop', hasError: 1 });
  const drift = new DatabaseSync(':memory:');
  t.after(() => drift.close());
  // A flattened fake table cannot certify the installed JSON-backed schema.
  drift.exec('CREATE TABLE message (id TEXT, session_id TEXT, role TEXT, parentID TEXT, providerID TEXT, modelID TEXT, time_created INTEGER, tokens_output INTEGER)');
  assert.throws(() => projectReceiptRows(drift, 'ses_one'), /schema_mismatch/);
  const malformed = new DatabaseSync(':memory:');
  t.after(() => malformed.close());
  malformed.exec('CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)');
  malformed.prepare('INSERT INTO message VALUES (?,?,?,?,?)').run('x', 'ses_x', 1, 1, 'not json');
  assert.throws(() => projectReceiptRows(malformed, 'ses_x'), /schema_mismatch/);
});

test('the native receipt reads the exact JSON schema from the single isolated DB', async t => {
  const root = await mkdtemp(join(tmpdir(), 'opencode-data-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const db = new DatabaseSync(join(root, 'opencode.db'));
  db.exec('CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)');
  const insert = db.prepare('INSERT INTO message VALUES (?,?,?,?,?)');
  insert.run('u1', 'ses_one', 5_000, 5_000, JSON.stringify({ role: 'user' }));
  insert.run('a1', 'ses_one', 5_100, 5_100, JSON.stringify({ role: 'assistant', parentID: 'u1', providerID: 'subq',
    modelID: 'subq-savant-1.4', time: { created: 5_100, completed: 5_200.5 }, tokens: { output: 9 }, finish: 'stop',
    content: 'SECRET TRANSCRIPT' }));
  db.close();
  assert.deepEqual(readOpenCodeReceipt({ dataRoot: root, nativeSessionId: 'ses_one',
    runInterval: { start: 5_000, end: 10_000 }, shutdownConfirmed: true }),
  { assistants: 1, linkedUserMessages: 1, userParents: 1, observedOutput: 1, provider: 'subq', model: 'subq-savant-1.4', pass: true });
  assert.throws(() => readOpenCodeReceipt({ dataRoot: root, nativeSessionId: 'ses_one',
    runInterval: { start: 5_000, end: 10_000 }, shutdownConfirmed: false }), /unproven_shutdown/);
});

test('the native receipt fails closed end to end through readOpenCodeReceipt', async t => {
  const root = await mkdtemp(join(tmpdir(), 'opencode-receipt-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const db = new DatabaseSync(join(root, 'opencode.db'));
  db.exec('CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)');
  const insert = db.prepare('INSERT INTO message VALUES (?,?,?,?,?)');
  const epoch = 1_700_000_000_000;
  const at = offset => (epoch + offset) / 1000;
  const user = (session, createdAt = 1_000) => insert.run(session + '_u', session, at(createdAt), at(createdAt),
    JSON.stringify({ role: 'user' }));
  const assistant = (session, over = {}) => {
    const { id = session + '_a', createdAt = 2_000, completedAt = 3_000, output = 7, finish = 'stop', error } = over;
    insert.run(id, session, at(createdAt), at(createdAt), JSON.stringify({ role: 'assistant', parentID: session + '_u',
      providerID: 'subq', modelID: 'subq-savant-1.4', time: { created: at(createdAt), completed: at(completedAt) },
      tokens: { output }, finish, ...(error === undefined ? {} : { error }) }));
  };
  user('ses_valid'); assistant('ses_valid');
  user('ses_bad_tool_output');
  assistant('ses_bad_tool_output', { id: 'ses_bad_tool_output_t', createdAt: 1_500, completedAt: 1_800,
    output: 'malformed', finish: 'tool-calls' });
  assistant('ses_bad_tool_output');
  user('ses_two_stops'); assistant('ses_two_stops');
  assistant('ses_two_stops', { id: 'ses_two_stops_a2', createdAt: 2_100, completedAt: 2_600 });
  user('ses_tie');
  assistant('ses_tie', { id: 'ses_tie_t', createdAt: 2_000, completedAt: 2_100, output: 0, finish: 'tool-calls' });
  assistant('ses_tie');
  user('ses_reversed'); assistant('ses_reversed', { createdAt: 3_000, completedAt: 2_000 });
  user('ses_outside'); assistant('ses_outside', { createdAt: 500_000, completedAt: 500_100 });
  user('ses_null_error'); assistant('ses_null_error', { error: null });
  user('ses_unknown_finish'); assistant('ses_unknown_finish', { finish: 'length' });
  db.close();
  const cases = [
    ['valid seconds chain', 'ses_valid',
      { assistants: 1, linkedUserMessages: 1, userParents: 1, observedOutput: 1, provider: 'subq', model: 'subq-savant-1.4', pass: true }],
    ['malformed tool output', 'ses_bad_tool_output', /invalid_output_tokens/],
    ['two distinct stops', 'ses_two_stops', /ambiguous_terminal_stop/],
    ['time tie', 'ses_tie', /work_after_terminal/],
    ['reversed times', 'ses_reversed', /invalid_message_time/],
    ['outside interval', 'ses_outside', /message_outside_run_interval/],
    ['explicit null error', 'ses_null_error', /message_error/],
    ['unknown finish', 'ses_unknown_finish', /incomplete_message/],
  ];
  for (const [name, nativeSessionId, expected] of cases) {
    const read = () => readOpenCodeReceipt({ dataRoot: root, nativeSessionId,
      runInterval: { start: epoch, end: epoch + 10_000 }, shutdownConfirmed: true });
    if (expected instanceof RegExp) assert.throws(read, expected, name);
    else assert.deepEqual(read(), expected, name);
  }
});

test('the receipt database must be the single database inside the isolated data root', async t => {
  const root = await mkdtemp(join(tmpdir(), 'opencode-data-'));
  const outsideRoot = await mkdtemp(join(tmpdir(), 'opencode-outside-'));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(outsideRoot, { recursive: true, force: true })]));
  assert.throws(() => findReceiptDatabase(root), /missing_isolated_db/);
  const first = new DatabaseSync(join(root, 'opencode.db')); first.close();
  assert.equal(findReceiptDatabase(root), realpathSync(join(root, 'opencode.db')));
  const second = new DatabaseSync(join(root, 'other.sqlite')); second.close();
  assert.throws(() => findReceiptDatabase(root), /schema_mismatch/);
  const outside = join(outsideRoot, 'outside.db');
  new DatabaseSync(outside).close();
  assert.throws(() => containedReceiptDatabase({ dataRoot: root, dbPath: outside }), /db_path_outside_profile/);
});

test('a bound native session is read only from the exact chat thread', async t => {
  const root = await mkdtemp(join(tmpdir(), 'opencode-sessions-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'agent'), { recursive: true });
  const store = rows => writeFile(join(root, 'agent', 'agent-sessions.json'), JSON.stringify(rows));
  await store([{ conversationId: 'jenzi/thread-1', sessionId: 'ses_one' },
    { conversationId: 'app/thread-1', sessionId: 'ses_two' }]);
  // Exact conversation ID only: no suffix-derived match.
  assert.equal(await boundSessionId({ profile: root, conversationId: 'thread-1' }), undefined);
  assert.equal(await boundSessionId({ profile: root, conversationId: 'jenzi/thread-1' }), 'ses_one');
  await store([{ conversationId: 'jenzi/thread-1', sessionId: 'loose-id' }]);
  assert.equal(await boundSessionId({ profile: root, conversationId: 'jenzi/thread-1' }), undefined);
});

test('canonical SubQ lease verifies the helper info owner, parent, freshness and case binding', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'subq-lock-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const lockDir = join(dir, '.subq-lock');
  await mkdir(lockDir);
  const app = canonicalLeaseApp({ scenario: 'web-react', id: 'react-todo', model: 'subq/subq-savant-1.4' });
  const now = Date.now();
  const write = text => writeFile(join(lockDir, 'info'), text);
  const env = { SUBQ_LOCK_DIR: lockDir };
  await write('123 ' + app + ' ' + Math.floor(now / 1000) + '\n');
  const lease = verifyCanonicalLease({ env, canonicalDir: lockDir, ppid: 123, now, expectedApp: app, alive: () => true });
  assert.equal(lease.pid, 123);
  lease.revalidate();
  assert.throws(() => verifyCanonicalLease({ env, canonicalDir: lockDir, ppid: 124, now, expectedApp: app, alive: () => true }), /owner/);
  assert.throws(() => verifyCanonicalLease({ env, canonicalDir: lockDir, ppid: 123, now, expectedApp: 'other', alive: () => true }), /bound/);
  assert.throws(() => verifyCanonicalLease({ env, canonicalDir: lockDir, ppid: 123, now: now + 400_000, expectedApp: app, alive: () => true }),
    /stale/);
  assert.throws(() => verifyCanonicalLease({ env, canonicalDir: lockDir, ppid: 123, now, expectedApp: app, alive: () => false }),
    /no longer running/);
  await write('123 ' + app + ' ' + (lease.startedAt - 1) + '\n');
  assert.throws(() => lease.revalidate(), /SUBQ_LEASE_CHANGED/);
  await write('123 ' + app + ' ' + lease.startedAt + '\n');
  const expiring = verifyCanonicalLease({ env, canonicalDir: lockDir, ppid: 123, now, expectedApp: app, alive: () => true,
    clock: () => now + 400_000 });
  assert.throws(() => expiring.revalidate(), /SUBQ_LEASE_INVALID.*stale/);
  await write('123 ' + app + ' 1600000000\n');
  assert.throws(() => lease.revalidate(), /stale/);
  assert.deepEqual(parseLockInfo('7 app 10\n'), { pid: 7, app: 'app', startedAt: 10 });
  assert.throws(() => parseLockInfo('7 app'), /pid app start_epoch/);
  // A resolved but empty census is stopped; a missing census or error is not.
  assert.deepEqual(nativeJoinOutcome({ exited: true, remainingPids: [7] }), { status: 'stopped' });
  assert.deepEqual(nativeJoinOutcome({ exited: false, remainingPids: [7] }), { status: 'survived', remainingPids: [7] });
  assert.equal(nativeJoinOutcome({ exited: false }).status, 'unknown');
  assert.equal(nativeJoinOutcome({ exited: false, censusError: 'process list failed' }).status, 'unknown');
  assert.deepEqual(watchdogDisposition([]), { exit: 2 });
  assert.equal(watchdogDisposition(['Shell shutdown exceeded 20s']).hold, true);
});

test('dispatch requires a current coordinator lease', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-lease-dispatch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const lockDir = join(dir, '.subq-lock');
  await mkdir(lockDir);
  const app = canonicalLeaseApp({ scenario: 'web-react', id: 'react-todo', model: 'subq/subq-savant-1.4' });
  const now = Date.now();
  let time = now;
  await writeFile(join(lockDir, 'info'), '123 ' + app + ' ' + Math.floor(now / 1000) + '\n');
  const admission = verifyCanonicalLease({ env: { SUBQ_LOCK_DIR: lockDir }, canonicalDir: lockDir, ppid: 123,
    expectedApp: app, alive: () => true, now, clock: () => time });
  const check = await startCheck({ headless: true });
  t.after(() => check.close());
  const page = await check.page();
  await page.exposeFunction('finishPreparation', () => { time += 400_000; });
  await page.route('http://fixture.test/', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
    <aside aria-label="Assistant"><input placeholder="Message Jenzi…">
      <button onclick="submitTurn()">Send</button></aside>
    <script>
      async function submitTurn() {
        await window.finishPreparation();
        await fetch('/api/tools/call', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ tool: 'agent.reply.start',
            input: { requestedMode: 'local-cli', selection: { agentId: 'opencode', model: 'fixture' } } }) });
      }
    </script>`
  }));
  let dispatched = 0;
  await page.route('**/api/tools/call', route => {
    dispatched++;
    return route.fulfill({ status: 500 });
  });
  await page.goto('http://fixture.test/');
  assert.equal(await page.getByRole('complementary', { name: 'Assistant' }).isVisible(), true);
  page.on('pageerror', error => t.diagnostic(error.message));
  page.on('requestfailed', request => t.diagnostic(request.failure()?.errorText));
  const trace = openTrace(join(dir, 'trace.sqlite'), 'lease-dispatch');
  t.after(() => trace.close());
  await assert.rejects(sendTurn({ page, turn: { say: 'Fixture prompt' },
    selection: { engine: 'opencode', model: 'fixture' }, seconds: 10, trace, admission }), /SUBQ_LEASE_DISPATCH/);
  assert.equal(dispatched, 0);
});

test('unconfirmed cleanup holds the eval subprocess through completion', async t => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const lifetimeUrl = new URL('./eval-lifetime.mjs', import.meta.url).href;
  const cleanupUrl = new URL('../../features/chat/src/server/native-cleanup.ts', import.meta.url).href;
  for (const detail of ['Shell shutdown exceeded deadline', 'Native child still running']) {
    await t.test(detail, async () => {
      const script = `
        import { createEvalLifetime } from ${JSON.stringify(lifetimeUrl)};
        import { watchdogDisposition } from ${JSON.stringify(cleanupUrl)};
        const lifetime = createEvalLifetime();
        const outcome = watchdogDisposition([${JSON.stringify(detail)}]);
        if (process.argv[1] === 'watchdog') {
          const cleanup = Promise.withResolvers();
          void lifetime.onWatchdog(() => cleanup.promise);
          const completion = lifetime.complete({ exit: 0 });
          cleanup.resolve(outcome);
          await completion;
        } else await lifetime.complete(outcome);
        console.log('completion reached');
      `;
      const child = spawn(process.execPath, ['--input-type=module', '-e', script,
        detail.startsWith('Shell') ? 'watchdog' : 'normal'], { stdio: ['ignore', 'pipe', 'pipe'] });
      const exited = once(child, 'exit');
      try {
        const [[stdout], [stderr]] = await bounded(() => Promise.all([
          once(child.stdout, 'data'), once(child.stderr, 'data'),
        ]), 5000, 'Subprocess disposition');
        assert.match(stdout.toString(), /completion reached/);
        assert.match(stderr.toString(), /EVAL_TERMINATION_UNCONFIRMED/);
        const state = await Promise.race([exited, new Promise(resolve => setTimeout(() => resolve('held'), 100))]);
        assert.equal(state, 'held');
      } finally { child.kill(); await exited; }
    });
  }
});

test('phone diagnostics report the checked revision and only a current alert', async t => {
  const check = await startCheck({ headless: true, onWatchdog: () => {} });
  t.after(() => check.close());
  const page = await check.page();
  await page.setContent(`<section aria-label="Real phone preview">
    <p role="alert">Earlier Metro failure</p>
    <button onclick="this.parentElement.dataset.checkedRevision='one';this.remove()">Start phone preview</button>
    <button onclick="this.parentElement.querySelector('[role=alert]').textContent='Current failure'">Restart phone preview</button>
    </section>`);
  await checkedPanel(page, 'one', { prompted: true });
  await assert.rejects(checkedPanel(page, 'two', { restart: true, timeoutMs: 400 }), error => {
    assert.match(error.message, /checked revision wait: expected revision two, actual one/);
    assert.match(error.message, /alert now: Current failure/);
    assert.doesNotMatch(error.message, /Earlier Metro failure/);
    return true;
  });
  assert.equal(sanitizePhoneDiagnostic('Metro http://192.168.1.5:8081 sk-abcdefgh1234'),
    'Metro [REDACTED:phone_url] [REDACTED:phone_token]');
});

test('readQr reports a pre-existing alert on timeout but still fails on a new one', async t => {
  const { readQr } = await import('../../apps/shell/e2e/phone-preview.mjs');
  const check = await startCheck({ headless: true, onWatchdog: () => {} });
  t.after(() => check.close());
  const page = await check.page();
  await page.setContent('<section aria-label="Real phone preview"><p role="alert">Old failure https://fixture.invalid sk-abcdefgh1234</p></section>');
  await assert.rejects(readQr(page, 300), error => {
    assert.match(error.message, /PHONE_QR_WAIT.*alert \(pre-existing\): Old failure/);
    assert.doesNotMatch(error.message, /fixture\.invalid|abcdefgh1234/);
    return true;
  });
  const pending = readQr(page, 5000);
  await new Promise(resolve => setTimeout(resolve, 150));
  await page.locator('p').evaluate(node => { node.textContent = 'New failure exp://fixture.invalid pk-ijklmnop5678'; });
  await assert.rejects(pending, error => {
    assert.match(error.message, /PHONE_QR_ALERT: New failure/);
    assert.doesNotMatch(error.message, /fixture\.invalid|ijklmnop5678/);
    return true;
  });
});

test('phone creation requires saved screen content in this app, not just metadata or a reply', async () => {
  const { checkCase } = await import('./checks.mjs');
  const verify = files => checkCase({ result: { checked: [] }, profile: '/fixture', turns: [],
    item: { checks: ['pocket-notes'] }, call: async tool => tool === 'apps.list'
      ? [{ id: 'notes', platform: 'expo', name: 'Pocket Notes' }] : { files } });
  await verify({ 'mobile/src/App.tsx': 'export default function App(){return <Text>Pocket Notes</Text>}' });
  await assert.rejects(verify({ 'mobile/app.json': 'Pocket Notes', 'mobile/src/App.tsx': 'export default () => null' }), /Pocket Notes/);
});

test('Pocket Notes requires the imported Expo switch and reversible filtering in the rendered screen', { timeout: 30_000 }, async t => {
  const { verifyNotesSwitch } = await import('./notes-switch.mjs');
  const { phoneStarter } = await import('../../apps/shell/server/starter.ts');
  const check = await startCheck({ headless: true, onWatchdog: () => {} });
  t.after(() => check.close());
  const phone = await check.page();
  const code = `import { Host, Switch as Toggle } from '@expo/ui';
    import { useState } from 'react';
    export default function App() {
      const [hide, setHide] = useState(false);
      return <Host><Toggle value={hide} label="Hide archived" onValueChange={setHide} /></Host>;
    }`;
  const verify = source => verifyNotesSwitch({ 'mobile/src/App.tsx': source }, phone);
  const render = handler => phone.setContent(`<label><input type="checkbox" role="switch"
    onchange="${handler}">Hide archived</label><p>Packing list</p><p id="receipt">Archived receipt</p>`);
  await render('document.getElementById(&quot;receipt&quot;).hidden = this.checked');
  await verify(code);
  for (const source of [
    phoneStarter['mobile/src/App.tsx'], '/* ' + code + ' */',
    code.replace('@expo/ui', 'react-native'), code.replace('import { Host', 'import type { Host'),
    code.replace('Switch as Toggle', 'Switch'), code.replace(' onValueChange={setHide}', ''),
    code.replace('Hide archived', 'Quiet mode'), code.replace('<Toggle', '<OtherSwitch'),
  ]) await assert.rejects(verify(source), /@expo\/ui Switch/);
  await render('');
  await assert.rejects(verify(code), /Archived receipt/);
  await render('document.getElementById(&quot;receipt&quot;).hidden = true');
  await assert.rejects(verify(code), /Archived receipt/);
  await render('document.querySelectorAll(&quot;p&quot;).forEach(p => p.hidden = this.checked)');
  await assert.rejects(verify(code), /Packing list/);
});

test('adding a face requires the same app, a successful tool call, a real phone entry and unchanged web and core', async () => {
  const { verifyAddedPhone } = await import('./journey.mjs');
  const before = { id: 'notes', platform: 'react', revision: { revisionId: 'one' },
    files: { 'web/index.html': 'web', 'web/src/App.jsx': 'web', 'core/title.ts': 'core', 'jenzi.json': '{"version":1,"faces":["web"]}' } };
  const after = { platform: 'react', revision: { revisionId: 'two' }, files: { ...before.files,
    'web/index.html': 'web', 'mobile/index.js': 'entry', 'mobile/src/App.tsx': "import { title } from '../../core/title';",
    'package.json': '{"dependencies":{"expo":"fixture"}}', 'jenzi.json': '{"version":1,"faces":["web","mobile"]}' } };
  const app = { id: 'notes', platform: 'react', faces: { web: true, mobile: true } };
  const turn = { input: { id: 'notes' }, runs: [{ tools: [{ name: 'apps.add_face', is_error: 0 }] }], events: [] };
  const verify = overrides => verifyAddedPhone({ app, before, after, turn, ...overrides });
  verify({});
  assert.throws(() => verify({ app: { ...app, id: 'replacement' } }), /same app/);
  assert.throws(() => verify({ turn: { ...turn, runs: [{ tools: [{ name: 'apps.add_face', is_error: 1 }] }] } }), /apps.add_face/);
  assert.throws(() => verify({ after: { ...after, revision: before.revision } }), /revision/);
  for (const path of ['core/title.ts', 'web/src/App.jsx', 'mobile/src/App.tsx', 'jenzi.json']) {
    const files = { ...after.files };
    delete files[path];
    assert.throws(() => verify({ after: { ...after, files } }), path);
  }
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

test('cold phone cases require a scoped SDK answer before the exact revision', { timeout: 60_000 }, async t => {
  const { readyPhone } = await import('./checks.mjs');
  const { observePhoneSetup } = await import('./phone-setup.mjs');
  const { expoDependencies } = await import('../../apps/shell/server/starter.ts');
  const check = await startCheck({ headless: true, onWatchdog: () => {} });
  t.after(() => check.close());
  // Browser-only fixture. The real, scripted repair test above also exercises the shell and CLI boundary.
  const url = 'http://127.0.0.1:5830';
  for (const [id, platform, edit] of [
    ['expo-notes', 'expo'], ['one-app-two-faces', 'linked'], ['web-adds-phone', 'react'],
    ['lobby-phone-then-app-chat', 'expo', true], ['lobby-both-beyond-the-starter', 'linked', true],
    ['phone-bundle-error', 'expo'],
  ]) await t.test(id, async () => {
    const page = await check.page();
    const prompted = platform === 'expo' && id !== 'phone-bundle-error';
    const result = { evidence: [], approvals: [] };
    const context = { page, result, url, item: { checks: ['ios-bundle'] } };
    observePhoneSetup(context);
    let answers = 0;
    await page.route('**/*', async route => {
      const request = route.request();
      if (request.url() === url + '/api/tools/call') {
        const { tool, input } = request.postDataJSON();
        assert.equal(input.id, id);
        if (tool === 'workspace.expo_answer') answers++;
        return route.fulfill({ json: {} });
      }
      if (request.url() !== url + '/workspace?app=' + id) return route.abort();
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<button role="tab" onclick="document.querySelector('details')?.setAttribute('open', '')">Phone</button>
        <section aria-label="Real phone preview"></section>
        <details class="expo-download-approval" ${platform === 'expo' ? 'open' : ''}><summary>Download</summary>
        <iframe title="Expo download approval" sandbox="allow-scripts" srcdoc="<p>Expo SDK ${expoDependencies.expo}</p>
        <p>https://registry.npmjs.org/</p><button onclick='parent.postMessage(1, &quot;*&quot;)'>Download once</button>"></iframe></details>
        <script>
          const panel = document.querySelector('section');
          const call = tool => fetch('/api/tools/call', {method:'POST',headers:{'content-type':'application/json'},
            body:JSON.stringify({tool,input:{id:${JSON.stringify(id)},decision:'download',token:'private-value'}})});
          async function start(revision) { await call('workspace.phone_preview'); panel.dataset.checkedRevision=revision; panel.textContent="Bundle checked"; }
          function offer(action, revision) {
            const button = document.createElement('button');
            button.textContent = action + ' phone preview';
            button.onclick = () => start(revision);
            panel.replaceChildren(button);
          }
          window.addEventListener('message', async () => {
            await call('workspace.expo_answer');
            document.querySelector('details').remove();
            if (${prompted}) offer('Start', 'first'); else start('first');
          });
        </script>` });
    });
    await page.goto(url + '/workspace?app=' + id);
    const source = { id, platform, faces: { web: platform !== 'expo', mobile: true }, revision: { revisionId: 'first' } };
    await readyPhone(context, source, { prompted, timeoutMs: 3000 });
    if (edit) {
      await page.evaluate(linked => linked ? window.start('second') : window.offer('Restart', 'second'), platform === 'linked');
      await readyPhone(context, { ...source, revision: { revisionId: 'second' } }, { restart: prompted, timeoutMs: 3000 });
    }
    assert.equal(answers, 1);
    assert.deepEqual(result.approvals, ['Download once']);
    assert.equal(result.sdkApprovedFor, id);
    assert.ok(result.evidence.includes('workspace.phone_preview HTTP 200'));
    assert.doesNotMatch(JSON.stringify(result), /private-value/);
    await page.close();
  });
});

test('scratch removal waits for confirmed shell drain after a deadline', async t => {
  const { teardownCase } = await import('./run-suite.mjs');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const closing = Promise.withResolvers();
  const closed = Promise.withResolvers();
  let removals = 0;
  const pending = teardownCase({
    check: { async close() { throw new Error('page failed'); } },
    shell: { async close() { closing.resolve(); await closed.promise; } },
    async removeScratch() { removals++; },
  });
  try {
    await closing.promise;
    t.mock.timers.tick(20_000);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(removals, 0);
  } finally { closed.resolve(); await pending; }
  assert.equal(removals, 1);
  const errors = await pending;
  assert.equal(errors.length, 2);
  assert.match(errors[0], /page failed/);
  assert.match(errors[1], /Shell shutdown exceeded 20s/);
});

test('receipt evidence resolves a single consistent session', async t => {
  const receipts = await import('./opencode-receipt.mjs');
  const { sessionIdFromEvents, resolveReceiptSession } = receipts;
  const events = (...ids) => ids.map(sessionId => ({ data: { sessionId } }));
  assert.throws(() => sessionIdFromEvents(events('ses_first', 'ses_second')), /conflicting_session_events/);
  const profile = await mkdtemp(join(tmpdir(), 'jenzi-receipt-session-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  await mkdir(join(profile, 'agent'));
  await writeFile(join(profile, 'agent', 'agent-sessions.json'), JSON.stringify([
    { conversationId: 'fixture/conversation', sessionId: 'ses_bound' },
  ]));
  const binding = { profile, conversationId: 'fixture/conversation' };
  assert.equal(await resolveReceiptSession({ ...binding, events: [] }), 'ses_bound');
  assert.equal(await resolveReceiptSession({ ...binding, events: events('ses_bound') }), 'ses_bound');
  await assert.rejects(resolveReceiptSession({ ...binding, events: events('ses_other') }), /session_binding_mismatch/);
});

test('phone restart distinguishes retained alerts from a recurrence', async t => {
  const check = await startCheck({ headless: true });
  t.after(() => check.close());
  const page = await check.page();
  await page.setContent(`<section aria-label="Real phone preview" data-checked-revision="one">
    <p role="alert">Retained
      Metro failure</p>
    <button>Restart phone preview</button></section>`);
  await page.getByRole('button', { name: 'Restart phone preview' }).evaluate(button => {
    button.onclick = () => setTimeout(() => { button.parentElement.dataset.checkedRevision = 'two'; }, 350);
  });
  await checkedPanel(page, 'two', { restart: true, timeoutMs: 2500 });
  await page.getByRole('button', { name: 'Restart phone preview' }).evaluate(button => {
    button.onclick = () => {
      const alert = button.parentElement.querySelector('[role=alert]');
      const previous = alert.textContent;
      alert.textContent = '';
      setTimeout(() => { alert.textContent = previous; }, 150);
    };
  });
  await assert.rejects(checkedPanel(page, 'three', { restart: true, timeoutMs: 2500 }), error => {
    assert.match(error.message, /PHONE_PANEL_ALERT/);
    assert.match(error.message, /Retained Metro failure/);
    assert.doesNotMatch(error.message, /Timeout.*exceeded/);
    return true;
  });
});

test('picker readback requires a concrete saved model', () => {
  const config = { mode: 'local-cli', localCli: { agentId: 'claude', modelByAgentId: {} } };
  assert.equal(selectionPersisted(config, { engine: 'claude', model: undefined }), false);
});

test('picker readback waits for the saved model and effort', async t => {
  const { waitForPersistedSelection } = await import('./chat-check.mjs');
  const check = await startCheck({ headless: true });
  t.after(() => check.close());
  const page = await check.page();
  const settings = (modelByAgentId, reasoning) => ({
    mode: 'local-cli', localCli: { agentId: 'claude', modelByAgentId, reasoningByAgentId: { claude: reasoning } },
  });
  const saved = settings({ claude: 'fixture-model' }, 'high');
  const responses = [settings({}, 'high'), settings({ claude: 'fixture-model' }, 'low'), saved];
  let reads = 0;
  await page.route('http://fixture.test/', route => route.fulfill({ contentType: 'text/html', body: '<main>Picker</main>' }));
  await page.route('**/api/ai-providers/settings', route => route.fulfill({ json: responses[Math.min(reads++, 2)] }));
  await page.goto('http://fixture.test/');
  const actual = await waitForPersistedSelection(page, { engine: 'claude', model: 'fixture-model', reasoning: 'high' });
  assert.deepEqual(actual, saved);
  assert.equal(reads, 3);
});

test('suite orchestration meets the complexity ceiling', async t => {
  const { spawnSync } = await import('node:child_process');
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-suite-lint-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const config = join(dir, 'oxlint.json');
  await writeFile(config, JSON.stringify({ rules: { complexity: ['error', { max: 10 }] } }));
  const result = spawnSync('node_modules/.bin/oxlint', ['-c', config, '--format', 'json', 'evals/lib/run-suite.mjs'], {
    cwd: new URL('../..', import.meta.url), encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(JSON.parse(result.stdout).number_of_files, 1);
});

test('overlapping suite completion paths report the case once', async t => {
  const { createCaseFinalizer } = await import('./run-suite.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-suite-finalize-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const item = { id: 'case', turns: [] };
  const result = { id: item.id, evidence: [], warnings: [] };
  const run = { scenario: 'fixture', engine: 'codex', trace: join(dir, 'trace.sqlite'), cases: [result] };
  const trace = openTrace(run.trace, 'fixture/case');
  const draining = Promise.withResolvers();
  const stopStarted = Promise.withResolvers();
  const log = t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  let stops = 0;
  let failure;
  const finalize = createCaseFinalizer({ dir, run, result, trace, item, engine: run.engine, started: Date.now(),
    failure: () => failure,
    async shutdown() {
      stops++;
      stopStarted.resolve();
      return draining.promise;
    },
  });
  const normal = finalize();
  await stopStarted.promise;
  failure = new Error('EVAL_WATCHDOG: The eval exceeded its hard deadline.');
  const watchdog = finalize();
  draining.resolve([]);
  await Promise.all([normal, watchdog]);
  assert.equal(stops, 1);
  assert.equal(log.mock.calls.length, 1);
  const artifact = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'));
  assert.equal(artifact.cases[0].status, 'fail');
  assert.match(artifact.cases[0].error, /EVAL_WATCHDOG/);
});
