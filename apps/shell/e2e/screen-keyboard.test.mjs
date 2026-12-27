import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { actionFixture } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/keyboard-scratch/', import.meta.url));

async function fixture(t) {
  await mkdir(scratchRoot, { recursive: true });
  const repoRoot = await mkdtemp(join(scratchRoot, 'checkout-'));
  return actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { repoRoot,
    folderPicker: { available: false, pick: async () => null } } });
}

const focused = tab => tab.evaluate(() => {
  const el = document.activeElement;
  return el === document.body ? 'body' : el.getAttribute('aria-label') || el.textContent.trim() || el.tagName;
});

async function openChat(tab) {
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await dock.waitFor();
  return dock;
}

test('Escape in a small page form closes that form, not the chat', { timeout: 150_000 }, async t => {
  const fx = await fixture(t);
  const app = await fx.call('apps.create', { name: 'Escape', platform: 'react' });
  await fx.call('secrets.save', { name: 'SAMPLE_KEY', value: 'dummy-value' });
  const tab = await fx.page('/secrets');
  const dock = await openChat(tab);

  const replace = tab.getByRole('row').filter({ hasText: 'SAMPLE_KEY' }).getByRole('button', { name: 'Replace' });
  await replace.click();
  const form = tab.getByRole('form', { name: 'Custom secret', exact: true });
  await form.getByLabel('Secret value', { exact: true }).press('Escape');
  assert.equal(await dock.isVisible(), true, 'Escape in the Replace form closed the chat');
  await form.getByRole('button', { name: 'Cancel', exact: true }).waitFor({ state: 'detached', timeout: 5000 });
  await tab.waitForFunction(() => document.activeElement?.textContent === 'Replace', undefined, { timeout: 5000 });

  const help = tab.getByText('How to get it', { exact: true }).first();
  await help.click();
  await help.press('Escape');
  assert.equal(await dock.isVisible(), true, 'Escape on an open section closed the chat');
  assert.equal(await help.evaluate(el => el.parentElement.open), false, 'The section stayed open');

  await form.getByLabel('Secret name', { exact: true }).press('Escape');
  assert.equal(await dock.isVisible(), true, 'Escape in a page field closed the chat');

  await tab.goto(fx.url + '/design?app=' + app.id);
  await openChat(tab);
  await tab.getByRole('button', { name: 'New board', exact: true }).first().click();
  await tab.getByLabel('Board name', { exact: true }).fill('Flow');
  await tab.getByRole('button', { name: 'Create board', exact: true }).click();
  const summary = tab.getByText('New screen', { exact: true });
  await summary.click();
  await summary.locator('..').locator('input, textarea, select').first().press('Escape');
  assert.equal(await tab.getByRole('complementary', { name: 'Assistant' }).isVisible(), true, 'Escape in New screen closed the chat');
  assert.equal(await summary.evaluate(el => el.parentElement.open), false, 'New screen stayed open');
  assert.equal(await focused(tab), 'New screen');
});

test('focus stays with the person after a control closes or disables itself', { timeout: 150_000 }, async t => {
  const fx = await fixture(t);
  const app = await fx.call('apps.create', { name: 'Focus', platform: 'react' });
  const tab = await fx.page('/settings');
  await openChat(tab);
  const toggle = tab.getByRole('button', { name: 'Toggle assistant', exact: true });
  await toggle.focus();
  await toggle.press('Enter');
  await tab.getByRole('complementary', { name: 'Assistant' }).waitFor({ state: 'hidden' });
  await tab.waitForTimeout(200);
  assert.equal(await focused(tab), 'Toggle assistant', 'Closing from the top bar moved focus elsewhere');

  await tab.goto(fx.url + '/workspace?app=' + app.id);
  const open = tab.getByRole('button', { name: 'Open terminal', exact: true });
  await open.focus();
  await open.press('Enter');
  const command = tab.getByRole('textbox', { name: 'Terminal command', exact: true });
  await command.waitFor();
  await tab.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Terminal command', undefined, { timeout: 8000 });
  const close = tab.getByRole('button', { name: 'Close terminal', exact: true });
  await close.focus();
  await close.press('Enter');
  await close.waitFor({ state: 'detached' });
  await tab.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Open terminal', undefined, { timeout: 8000 });

  await tab.goto(fx.url + '/settings?tab=agents');
  const lock = tab.getByRole('button', { name: 'Lock local access', exact: true });
  await lock.focus();
  await lock.press('Enter');
  await tab.waitForFunction(() => document.activeElement?.textContent === 'Unlock local access', undefined, { timeout: 8000 });
});

test('Tab reaches the panel under each tab strip, even an empty one', { timeout: 150_000 }, async t => {
  const fx = await fixture(t);
  const app = await fx.call('apps.create', { name: 'Panels', platform: 'react' });
  const phone = await fx.call('apps.create', { name: 'Phone panels', platform: 'expo' });
  const tab = await fx.page('/settings');
  const unreachable = [];
  for (const route of ['/settings', '/plugins', '/agent-plugins', '/workspace?app=' + app.id, '/expo?app=' + phone.id]) {
    await tab.goto(fx.url + route);
    const panels = tab.locator('.jenzi-settings-body, .jenzi-plugins-body, .workbench-body[role="tabpanel"], .expo-section');
    await panels.filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    const found = await panels.evaluateAll(all => all.map(el => ({ name: el.getAttribute('aria-label'), tab: el.tabIndex })));
    unreachable.push(...found.filter(panel => panel.tab !== 0).map(panel => route.split('?')[0] + ' ' + panel.name));
  }
  assert.deepEqual(unreachable, []);
});
