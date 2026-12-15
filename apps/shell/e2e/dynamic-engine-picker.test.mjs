import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presets } from '@jenzi/ai-providers';
import { actionFixture } from './action-fixture.mjs';

const unsupported = [
  { id: 'hermes', name: 'Hermes', available: true, authStatus: 'ok', unsupportedReason: 'Cannot enforce native tool limits.' },
  { id: 'nebula-fixture', name: 'Nebula CLI', available: true, authStatus: 'ok', unsupportedReason: 'No launch adapter.' },
];
const agents = [
  { id: 'offline-fixture', name: 'Offline CLI', available: false },
  ...unsupported,
  { id: 'codex', name: 'Studio Codex', available: true, supportsNativeToolAccess: true, authStatus: 'ok',
    models: [{ id: 'studio-small', label: 'Studio Small' }, { id: 'studio-default', label: 'Studio Default' }],
    defaultModel: 'studio-default' },
  { id: 'claude', name: 'Claude Code', available: true, supportsNativeToolAccess: true, authStatus: 'ok',
    models: [{ id: 'claude-sonnet-fixture', label: 'Fixture Sonnet' }] },
];

async function dockFixture(t, inventory) {
  const fixture = await actionFixture(t, { sandbox: true });
  const tab = await fixture.page('/');
  const page = await tab.context().newPage();
  const launches = [];
  await page.route('**/api/tools/call', route => {
    const { tool } = route.request().postDataJSON();
    if (tool === 'agent.inventory') return route.fulfill({ json: inventory });
    if (tool === 'agent.reply.start') {
      launches.push(tool);
      return route.abort();
    }
    return route.fallback();
  });
  const dock = page.getByRole('complementary', { name: 'Assistant' });
  const picker = dock.getByRole('button', { name: 'Choose AI runtime' });
  const menu = page.getByRole('dialog', { name: 'Choose AI runtime' });
  const endpoint = fixture.url + '/api/ai-providers/settings';
  const open = () => page.goto(fixture.url + '/agent-chat');
  return { page, picker, menu, dock, endpoint, open, launches };
}

test('dock shows detected unsupported CLIs, uses the first runnable default, then keeps the saved choice',
  { timeout: 90_000 }, async t => {
    const { page, picker, menu, endpoint, open, launches } = await dockFixture(t, agents);
    await open();
    const selected = title => picker.and(page.getByTitle(title)).waitFor();
    await selected(/Studio Codex · Studio Default$/);
    await picker.click();
    for (const { name, unsupportedReason } of unsupported) {
      const row = menu.getByRole('radio', { name: new RegExp('^' + name) });
      await row.waitFor();
      assert.equal(await row.isDisabled(), true, name);
      assert.match(await row.innerText(), /detected, not supported yet/i);
      assert.ok((await row.innerText()).includes(unsupportedReason), name);
      await row.evaluate(button => button.click());
      assert.equal(await row.getAttribute('aria-checked'), 'false');
    }
    await menu.getByRole('radio', { name: /^Studio Codex/, checked: true }).waitFor();
    const saved = page.waitForResponse(response => response.url() === endpoint && response.request().method() === 'POST'
      && response.request().postDataJSON().next?.localCli?.agentId === 'claude');
    await menu.getByRole('radio', { name: /^Claude Code/ }).click();
    assert.equal((await saved).status(), 200);
    await open();
    await selected(/Claude Code · Fixture Sonnet$/);
    await picker.click();
    await menu.getByRole('radio', { name: /^Claude Code/, checked: true }).waitFor();
    assert.deepEqual(launches, []);
  });

test('a detected-only inventory cannot start a dock turn', { timeout: 60_000 }, async t => {
  const { picker, dock, menu, open, launches } = await dockFixture(t, unsupported);
  await open();
  await picker.click();
  await menu.getByRole('radio', { name: /^Nebula CLI/, disabled: true }).waitFor();
  await picker.click();
  await dock.getByPlaceholder('Message Jenzi…').fill('Blocked fixture');
  assert.equal(await dock.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true);
  assert.deepEqual(launches, []);
});

test('the BYOK trigger renders Jini’s preset initial when there is no provider artwork', { timeout: 60_000 }, async t => {
  const { page, picker, endpoint, open, launches } = await dockFixture(t, agents);
  const { id, title, protocol, baseUrl } = presets.find(preset => preset.id === 'anthropic');
  const byok = { providerId: id, protocol, baseUrl, model: 'fixture-model', apiKey: '' };
  await page.route(endpoint, route => route.fulfill({ json: { mode: 'byok', localCli: { agentId: null }, byok } }));
  await page.route('**/api/ai-providers/credential', route => route.fulfill({ json: {
    data: { providerId: id, protocol, baseUrl, isSet: true, masked: '••••fake' },
  } }));
  await page.route('**/api/ai-providers/models', route => route.fulfill({ json: { ok: true, models: [byok.model] } }));
  await open();
  await picker.and(page.getByTitle(title + ' · ' + byok.model)).waitFor();
  assert.equal(await picker.locator('.agent-icon-fallback').innerText(), id[0].toUpperCase());
  assert.deepEqual(launches, []);
});
