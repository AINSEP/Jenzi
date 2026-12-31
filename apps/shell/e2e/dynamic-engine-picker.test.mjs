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
  const picker = dock.getByRole('button', { name: 'Choose agent' });
  const menu = page.getByRole('dialog', { name: 'Choose agent' });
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
  assert.equal(await dock.locator('textarea.jini-composer-input').isDisabled(), true);
  assert.equal(await dock.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true);
  assert.equal(await picker.isEnabled(), true);
  await picker.click();
  await menu.getByRole('radio', { name: /^Hermes/, disabled: true }).waitFor();
  assert.deepEqual(launches, []);
});

test('a saved but unsupported CLI cannot silently switch a turn to another provider', { timeout: 60_000 }, async t => {
  const { page, picker, menu, dock, open, endpoint, launches } = await dockFixture(t, agents);
  const changes = [];
  await page.route(endpoint, async route => {
    if (route.request().method() === 'GET') {
      const config = await (await route.fetch()).json();
      return route.fulfill({ json: { ...config, localCli: { agentId: 'nebula-fixture' } } });
    }
    changes.push(route.request().postDataJSON().next.localCli.agentId);
    return route.fulfill({ json: ['localCli.agentId'] });
  });
  await open();
  await dock.getByRole('alert').filter({ hasText: /Nebula CLI.*No launch adapter/ }).waitFor();
  assert.equal(await dock.locator('textarea.jini-composer-input').isDisabled(), true);
  assert.deepEqual(changes, []);
  await picker.click();
  const saved = page.waitForResponse(response => response.url() === endpoint && response.request().method() === 'POST');
  await menu.getByRole('radio', { name: /^Studio Codex/ }).click();
  assert.equal((await saved).status(), 200);
  assert.deepEqual(changes, ['codex']);
  await picker.and(page.getByTitle(/Studio Codex · Studio Default$/)).waitFor();
  assert.deepEqual(launches, []);
  // A settings read may still be in the handler above; closing the page under it fails the whole file.
  await page.unrouteAll({ behavior: 'wait' });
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

test('the menu’s Set up row for an API key opens Jenzi’s AI agent settings', { timeout: 60_000 }, async t => {
  const { page, picker, menu, open, launches } = await dockFixture(t, agents);
  await open();
  await picker.click();
  // The row's name also carries its "Set up" note.
  const row = menu.getByRole('button', { name: /^Use API · BYOK/ });
  await row.filter({ hasText: 'Set up' }).click();
  await page.waitForURL(url => url.pathname !== '/agent-chat');
  const { pathname, search } = new URL(page.url());
  assert.equal(pathname + search, '/settings?tab=agents');
  assert.deepEqual(launches, []);
});
