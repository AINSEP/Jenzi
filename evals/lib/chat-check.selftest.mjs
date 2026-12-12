import { bindShellSession } from '../../apps/shell/server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from '../../apps/shell/e2e/action-fixture.mjs';
import { useFixturePorts } from '../../apps/shell/e2e/sandbox-shell.mjs';
import { bounded, pick, sendTurn, startCheck, watchApprovals } from './chat-check.mjs';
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
    process.env = before;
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
