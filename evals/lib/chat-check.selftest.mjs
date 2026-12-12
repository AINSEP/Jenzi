import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from '../../apps/shell/e2e/action-fixture.mjs';
import { useFixturePorts } from '../../apps/shell/e2e/sandbox-shell.mjs';
import { bounded, pick, sendTurn, startCheck, watchApprovals } from './chat-check.mjs';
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
    const models = [{ id: 'gpt-6.2-sol', label: 'First' }, { id: 'gpt-6.1-sol', label: 'Second' }];
    const selection = { engine: 'codex', model: models[1].id, models };
    // Only the menu inventory is fixed. Replies must go through the shell and the sandbox CLI.
    await page.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
      ? route.fulfill({ json: [{ id: 'codex', name: 'Codex', available: true, authStatus: 'ok', models }] })
      : route.fallback());
    await page.goto(fixture.url + '/agent-chat');
    await pick(page, selection);
    const turn = { say: 'Fixture tool roster selftest' };
    const { runs } = await sendTurn({ page, turn, selection, seconds: 40, trace });
    await page.getByText('Fixture engine replied.', { exact: true }).first().waitFor();
    assert.ok((await fixture.log()).some(row => row.rosterTarget === 'selftest' && row.roster));
    assert.throws(() => verifyTrace(runs, { ...selection, model: models[0].id }), /Trace model/);
    assert.throws(() => verifyTrace(trace.since(trace.mark()).runs, selection), /No AI run/);
    t.diagnostic(JSON.stringify(runs));

    const approvals = [];
    const failure = watchApprovals(page, approvals, { allowDownloads: true });
    await page.setContent(`<iframe title="Expo download approval" srcdoc="<button onclick='this.remove()'>Download once</button>"></iframe>`);
    await Promise.race([failure, page.frameLocator('iframe').getByRole('button').waitFor({ state: 'detached' })]);
    assert.deepEqual(approvals, ['Download once']);
  } finally {
    trace?.close();
    await check.close();
  }
});

test('turn deadlines reject stalled work', async () => {
  await assert.rejects(bounded(() => new Promise(() => {}), 10, 'Chat turn'), /Chat turn exceeded/);
});
