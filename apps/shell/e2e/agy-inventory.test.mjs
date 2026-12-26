import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decodeSseStream } from '@jini-ai/core/primitives';
import { actionFixture } from './action-fixture.mjs';

test('full-only Antigravity stays discoverable with an explicit reason in Settings and the dock', { timeout: 60_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/fix-recent');
  const { call, page, isolated, request } = await actionFixture(t, { scratchRoot, sandbox: true });
  await call('chat.behavior.set', { key: 'shell', value: false });
  const tab = await page();
  const picker = tab.getByRole('button', { name: 'Choose agent' });
  await picker.click();
  const agy = tab.getByRole('radio', { name: /^(agy|Antigravity)/i });
  await agy.waitFor({ state: 'visible' });
  assert.ok(await agy.isDisabled());
  assert.match(await agy.innerText(), /full CLI access/);
  assert.equal(await tab.getByTestId('agy-setup-approval').count(), 0);

  const inventory = await call('agent.inventory', { rescan: true });
  const detected = inventory.find(agent => agent.id === 'antigravity');
  assert.equal(detected?.available, true);
  assert.match(detected.unsupportedReason, /full CLI access.*turn on Shell\./);
  const response = await request('agent.inventory', {}, 'text/event-stream');
  assert.equal(response.status, 200);
  const completed = [];
  for await (const frame of decodeSseStream({ source: response.body })) {
    if (frame.event === 'end') completed.push(JSON.parse(frame.data).orderedIds);
  }
  assert.deepEqual(completed, [inventory.map(row => row.id)], 'Settings and chat need the same final registry order');
  const calls = await isolated.agyCalls();
  assert.ok(calls.some(args => args[0] === '--version'), JSON.stringify(calls));
  assert.ok(calls.some(args => args[0] === 'models'), JSON.stringify(calls));
  await tab.goto(new URL('/settings?tab=agents', tab.url()).href);
  await tab.getByText(/Antigravity.*full CLI access/i).first().waitFor();
  assert.ok(inventory.some(row => row.id === 'opencode'), 'OpenCode remains in discovery without a fixed profile');
});

test('Settings keeps partial CLI discovery visible and saves the late scoped adapter’s effort as its exact model', { timeout: 60_000 }, async t => {
  const fixture = await actionFixture(t, { sandbox: true });
  const page = await fixture.page();
  // Simulate a scoped adapter with effort in its model ID. Hold only the last inventory row. Saving and readback stay on the sandbox shell.
  const agents = [
    { id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok', models: [] },
    { id: 'hermes', name: 'Hermes', available: true, authStatus: 'ok', models: [] },
    { id: 'codex', name: 'Codex', available: true, authStatus: 'ok',
      reasoningInModelId: { levels: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }] },
      models: [{ id: 'native-neon-low', label: 'Gemini 4 Neon (Low)' }, { id: 'native-neon-high', label: 'Gemini 4 Neon (High)' }] },
  ];
  // Settings streams rows. The reloaded dock requests a JSON snapshot and must see the same catalog.
  const catalog = tab => tab.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
    ? route.fulfill({ json: agents }) : route.fallback());
  await catalog(page);
  await page.addInitScript(agents => {
    const original = window.fetch;
    window.fetch = async (url, init) => {
      if (!String(url).endsWith('/api/tools/call') || typeof init?.body !== 'string' ||
          JSON.parse(init.body).tool !== 'agent.inventory') return original(url, init);
      if (new Headers(init.headers).get('accept') !== 'text/event-stream') return original(url, init);
      return new Response(new ReadableStream({ start(controller) {
        const send = (event, data) => controller.enqueue(new TextEncoder().encode('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'));
        send('agent', agents[1]);
        send('agent', agents[0]);
        window.finishInventory = (available = true) => {
          send('agent', { ...agents[2], available });
          // An older host still sends the empty end frame on the final rescan.
          send('end', available ? { orderedIds: agents.map(row => row.id) } : {});
          controller.close();
        };
      } }), { headers: { 'Content-Type': 'text/event-stream' } });
    };
  }, agents);
  await page.goto(fixture.url + '/settings?tab=agents');
  await page.getByTestId('jini-agent-select-hermes').waitFor();
  const pending = page.locator('.jini-local-cli-scope', { hasText: 'Still scanning for local CLIs…' });
  await pending.waitFor();
  await page.evaluate(() => window.finishInventory());
  await pending.waitFor({ state: 'hidden' });
  await page.locator('[data-testid="jini-agent-select-claude"][aria-pressed="true"]').waitFor();
  assert.equal(await page.getByTestId('jini-agent-select-hermes').getAttribute('aria-pressed'), 'false');
  await page.getByTestId('jini-agent-select-codex').click();
  await pending.waitFor({ state: 'hidden' });
  const endpoint = fixture.url + '/api/ai-providers/settings';
  // An async waitForFunction predicate returns a truthy Promise before the debounced save.
  // Observe the actual model write and then read the ledger independently of either page.
  const saved = page.waitForResponse(response => {
    const request = response.request();
    if (response.url() !== endpoint || request.method() !== 'POST') return false;
    const { next } = request.postDataJSON();
    return next?.localCli?.agentId === 'codex' && next.localCli.modelByAgentId?.codex === 'native-neon-high';
  });
  await page.getByTestId('jini-agent-reasoning-codex').selectOption('high');
  const receipt = await saved;
  assert.equal(receipt.status(), 200);
  assert.ok((await receipt.json()).includes('localCli.model'));
  const exactSelection = ({ mode, localCli }) => {
    assert.equal(mode, 'local-cli');
    assert.equal(localCli.agentId, 'codex');
    assert.equal(localCli.modelByAgentId?.codex, 'native-neon-high');
    assert.equal(localCli.reasoningByAgentId?.codex, undefined);
  };
  const persisted = await fetch(endpoint, { headers: { ...fixture.sessionHeaders(), origin: fixture.url } });
  assert.equal(persisted.status, 200);
  exactSelection(await persisted.json());
  const fresh = await page.context().newPage();
  await catalog(fresh);
  const restored = fresh.waitForResponse(response => response.url() === endpoint && response.request().method() === 'GET');
  await fresh.goto(fixture.url + '/agent-chat');
  const hydration = await restored;
  assert.equal(hydration.status(), 200);
  exactSelection(await hydration.json());
  const dock = fresh.getByRole('complementary', { name: 'Assistant' });
  const picker = dock.getByRole('button', { name: 'Choose agent' });
  await picker.and(dock.getByTitle(/Codex · Gemini 4 Neon \(High\)$/)).waitFor();
  await dock.getByRole('button', { name: /^Model: Gemini 4 Neon \(High\)$/ }).waitFor();
  assert.equal(await dock.getByRole('button', { name: /^Reasoning:/ }).count(), 0);
  await fresh.close();
  await page.goto(fixture.url + '/settings?tab=agents');
  await pending.waitFor();
  await page.evaluate(() => window.finishInventory(false));
  await page.locator('.jini-local-cli-scope', { hasText: /^Unavailable on this machine · Codex$/ }).waitFor();
  assert.equal(await page.getByTestId('jini-agent-select-codex').isDisabled(), true);
});
