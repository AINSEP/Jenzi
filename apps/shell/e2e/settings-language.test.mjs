import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('Settings switches the language and theme, persists them and shows agent inventory and version', { timeout: 120_000 }, async t => {
  const { page, restartShell } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const tab = await page('/settings');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  await nav.getByRole('link', { name: 'Dashboard' }).waitFor();
  // Tovu's layout: a SETTINGS kicker over the title, then one row of tabs, Language open first.
  const main = tab.locator('main');
  await main.locator('.jini-page-kicker', { hasText: 'Settings' }).waitFor();
  await main.getByRole('heading', { level: 1, name: 'Jenzi settings', exact: true }).waitFor();
  const tabs = main.getByRole('tablist', { name: 'Settings sections' });
  assert.deepEqual((await tabs.getByRole('tab').allInnerTexts()).map(text => text.trim()), ['Language', 'User interface', 'AI agent', 'Storage', 'About']);
  const language = tabs.getByRole('tab', { name: 'Language', exact: true });
  assert.equal(await language.getAttribute('aria-selected'), 'true', 'Settings opens on Language');
  assert.equal(await tab.locator('.jini-tabbed-dialog').count(), 0, 'The old side-list dialog is gone');
  await language.click();
  // The chosen language uses the accent of the sidebar's current page, not a grey tint.
  const chosen = tab.getByRole('radio', { name: /^English/ });
  await chosen.waitFor();
  const accent = await nav.locator('.cms-item.active').first().evaluate(item => getComputedStyle(item).backgroundColor);
  assert.equal(await chosen.evaluate(tile => getComputedStyle(tile).backgroundColor), accent, 'The chosen language is not the accent colour');
  await tab.getByRole('radio', { name: /^Español/ }).click();
  await tab.getByText('Administración', { exact: true }).first().waitFor();
  await tab.waitForLoadState('networkidle');
  await restartShell();
  await tab.reload();
  await tab.getByRole('link', { name: 'Ajustes', exact: true }).waitFor();
  await tab.getByRole('tab', { name: 'Idioma', exact: true }).click();
  await tab.getByRole('radio', { name: /^English/ }).click();
  // The color mode moved to Administration > Appearance; it must still survive a reload.
  await tab.getByRole('link', { name: 'Appearance', exact: true }).click();
  await tab.getByRole('radiogroup', { name: 'Color mode' }).getByRole('radio', { name: 'Dark', exact: true }).check();
  await tab.waitForFunction(() => document.documentElement.getAttribute('data-color-scheme') === 'dark');
  await tab.reload();
  await tab.waitForFunction(() => document.documentElement.getAttribute('data-color-scheme') === 'dark');
  await tab.getByRole('link', { name: 'Settings', exact: true }).click();
  // Each tab shows only its own body, and the open tab is in the URL.
  await tab.getByRole('tab', { name: 'AI agent' }).click();
  await tab.waitForURL(/\/settings\?tab=agents$/);
  await tab.getByText('Claude Code', { exact: true }).first().waitFor();
  assert.equal(await tab.getByRole('radio', { name: /^English/ }).count(), 0, 'The Language body stays hidden on another tab');
  await tab.getByRole('tab', { name: 'About' }).click();
  await tab.waitForURL(/\/settings\?tab=about$/);
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.notEqual(version, '0.0.0', 'About shows a real version, not the placeholder');
  await tab.getByText(version, { exact: true }).waitFor();
  assert.equal(await tab.getByRole('button', { name: 'Rescan local agents' }).count(), 0, 'The AI agent body stays hidden on About');
  // A deep link opens that tab directly.
  const deep = await page('/settings?tab=interface');
  await deep.getByRole('tab', { name: 'User interface', selected: true }).waitFor();
  await deep.getByRole('link', { name: 'Open Appearance' }).waitFor();
  await tab.getByRole('tab', { name: 'Language', exact: true }).click();
  await tab.getByRole('radio', { name: /^English/ }).waitFor();
  if (process.env.JENZI_TEST_SCRATCH_ROOT) await tab.screenshot({ path: join(process.env.JENZI_TEST_SCRATCH_ROOT, 'settings.png') });
});

test('About copies the installed version without leaving Settings', { timeout: 90_000 }, async t => {
  const { page } = await actionFixture(t, { sandbox: true });
  const tab = await page('/settings?tab=about');
  const panel = tab.getByRole('tabpanel', { name: 'About', exact: true });
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  await panel.getByText(version, { exact: true }).waitFor();
  await tab.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await panel.getByRole('button', { name: 'Copy version', exact: true }).click({ timeout: 5_000 });
  assert.equal(await tab.evaluate(() => navigator.clipboard.readText()), version);
  assert.equal(new URL(tab.url()).searchParams.get('tab'), 'about');
});

test('Storage shows and persists the automatic cleanup controls', { timeout: 120_000 }, async t => {
  const { call, page } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const tab = await page('/settings?tab=storage', { waitUntil: 'commit' });
  await tab.getByRole('tab', { name: 'Storage', exact: true, selected: true }).waitFor();
  const enabled = tab.getByRole('switch', { name: 'Automatically clear old diagnostic and cache data' });
  const days = tab.getByRole('spinbutton', { name: 'Keep data for this many days' });
  await enabled.waitFor();
  assert.equal(await enabled.isChecked(), true);
  assert.equal(await days.inputValue(), '60');

  const saved = () => tab.waitForResponse(response => response.ok()
    && response.url().endsWith('/api/tools/call')
    && response.request().postDataJSON()?.tool === 'settings.storage_retention.set');
  const daysSaved = saved();
  await days.fill('45');
  await tab.getByRole('button', { name: 'Save', exact: true }).click();
  await daysSaved;
  const disabled = saved();
  await enabled.uncheck();
  await disabled;
  assert.deepEqual(await call('settings.storage_retention.get', {}), { enabled: false, days: 45 });
  await tab.reload({ waitUntil: 'commit' });
  await enabled.waitFor();
  assert.equal(await enabled.isChecked(), false);
  assert.equal(await days.inputValue(), '45');
});
