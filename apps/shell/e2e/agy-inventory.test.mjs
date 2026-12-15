import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('antigravity is listed and selectable with no setup step, and a rescan finds it', { timeout: 60_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/fix-recent');
  const { call, page, isolated } = await actionFixture(t, { scratchRoot, sandbox: true });
  const tab = await page();
  const picker = tab.getByRole('button', { name: 'Choose AI runtime' });
  await picker.click();
  const agy = tab.getByRole('radio', { name: /^(agy|Antigravity) ·/i });
  await agy.waitFor({ state: 'visible' });
  assert.doesNotMatch(await agy.getAttribute('aria-label'), /needs setup/i);
  assert.equal(await tab.getByTestId('agy-setup-approval').count(), 0);

  const inventory = await call('agent.inventory', { rescan: true });
  assert.equal(inventory.find(agent => agent.id === 'antigravity')?.available, true);
  const calls = await isolated.agyCalls();
  assert.ok(calls.some(args => args[0] === '--version'), JSON.stringify(calls));
  assert.ok(calls.some(args => args[0] === 'models'), JSON.stringify(calls));
  await tab.goto(new URL('/settings?tab=agents', tab.url()).href);
  await tab.getByTestId('jini-agent-select-antigravity').waitFor();
  assert.equal(await tab.getByTestId('jini-agent-card-opencode').count(), 0);
});

test('Settings keeps partial CLI discovery visible and saves the late Antigravity effort as its exact model', { timeout: 60_000 }, async t => {
  const fixture = await actionFixture(t, { sandbox: true });
  const page = await fixture.page();
  // Hold just the last inventory row. Saving and readback stay on the sandbox shell.
  const agents = [
    { id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok', models: [] },
    { id: 'codex', name: 'Codex', available: true, authStatus: 'ok', models: [] },
    { id: 'antigravity', name: 'Antigravity', available: true, authStatus: 'ok',
      reasoningInModelId: { levels: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }] },
      models: [{ id: 'native-neon-low', label: 'Gemini 4 Neon (Low)' }, { id: 'native-neon-high', label: 'Gemini 4 Neon (High)' }] },
  ];
  // Settings streams rows. The reloaded dock requests a JSON snapshot and must see the same catalog.
  await page.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
    ? route.fulfill({ json: agents }) : route.fallback());
  await page.addInitScript(agents => {
    const original = window.fetch;
    window.fetch = async (url, init) => {
      if (!String(url).endsWith('/api/tools/call') || typeof init?.body !== 'string' ||
          JSON.parse(init.body).tool !== 'agent.inventory') return original(url, init);
      if (new Headers(init.headers).get('accept') !== 'text/event-stream') return original(url, init);
      return new Response(new ReadableStream({ start(controller) {
        const send = (event, data) => controller.enqueue(new TextEncoder().encode('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'));
        send('agent', agents[0]);
        send('agent', agents[1]);
        window.finishInventory = (available = true) => {
          send('agent', { ...agents[2], available });
          send('end', {});
          controller.close();
        };
      } }), { headers: { 'Content-Type': 'text/event-stream' } });
    };
  }, agents);
  await page.goto(fixture.url + '/settings?tab=agents');
  await page.getByTestId('jini-agent-select-codex').waitFor();
  const pending = page.getByText('Still scanning for local CLIs…', { exact: true });
  await pending.waitFor();
  await page.evaluate(() => window.finishInventory());
  await page.getByTestId('jini-agent-select-antigravity').click();
  await pending.waitFor({ state: 'hidden' });
  await page.getByTestId('jini-agent-reasoning-antigravity').selectOption('high');
  await page.waitForFunction(async () => {
    const response = await fetch('/api/ai-providers/settings');
    const { mode, localCli } = await response.json();
    return response.ok && mode === 'local-cli' && localCli.agentId === 'antigravity'
      && localCli.modelByAgentId?.antigravity === 'native-neon-high' && !localCli.reasoningByAgentId?.antigravity;
  });
  const restored = page.waitForResponse(response => response.url().endsWith('/api/ai-providers/settings')
    && response.request().method() === 'GET');
  await page.goto(fixture.url + '/agent-chat');
  const config = await (await restored).json();
  assert.equal(config.localCli.agentId, 'antigravity');
  assert.equal(config.localCli.modelByAgentId.antigravity, 'native-neon-high');
  const dock = page.getByRole('complementary', { name: 'Assistant' });
  const picker = dock.getByRole('button', { name: 'Choose AI runtime' });
  await picker.and(dock.getByTitle(/Antigravity · Gemini 4 Neon \(High\)$/)).waitFor();
  await dock.getByRole('button', { name: /^Model: Gemini 4 Neon \(High\)$/ }).waitFor();
  assert.equal(await dock.getByRole('button', { name: /^Reasoning:/ }).count(), 0);
  await page.goto(fixture.url + '/settings?tab=agents');
  await pending.waitFor();
  await page.evaluate(() => window.finishInventory(false));
  await page.getByText('Unavailable on this machine · Antigravity', { exact: true }).waitFor();
  assert.equal(await page.getByTestId('jini-agent-select-antigravity').isDisabled(), true);
});
