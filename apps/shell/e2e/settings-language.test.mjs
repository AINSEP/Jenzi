import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('Settings switches the language and theme, persists them and shows agent inventory and version', { timeout: 120_000 }, async t => {
  const { page, restartShell } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const tab = await page('/settings');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  await nav.getByRole('link', { name: 'Dashboard' }).waitFor();
  const language = tab.getByRole('button', { name: 'Language', exact: true });
  assert.equal(await language.count(), 1, 'The Settings route has no Language tab');
  await language.click();
  await tab.getByRole('radio', { name: /^Español/ }).click();
  await tab.getByText('Administración', { exact: true }).first().waitFor();
  await tab.waitForLoadState('networkidle');
  await restartShell();
  await tab.reload();
  await tab.getByRole('link', { name: 'Ajustes', exact: true }).waitFor();
  await tab.getByRole('button', { name: 'Idioma', exact: true }).click();
  await tab.getByRole('radio', { name: /^English/ }).click();
  // The color mode moved to Administration > Appearance; it must still survive a reload.
  await tab.getByRole('link', { name: 'Appearance', exact: true }).click();
  await tab.getByRole('radiogroup', { name: 'Color mode' }).getByRole('radio', { name: 'Dark', exact: true }).check();
  await tab.waitForFunction(() => document.documentElement.getAttribute('data-color-scheme') === 'dark');
  await tab.reload();
  await tab.waitForFunction(() => document.documentElement.getAttribute('data-color-scheme') === 'dark');
  await tab.getByRole('link', { name: 'Settings', exact: true }).click();
  await tab.getByRole('button', { name: 'AI agent' }).click();
  await tab.getByText('Claude Code', { exact: true }).first().waitFor();
  await tab.getByRole('button', { name: 'About' }).click();
  await tab.getByText('0.0.0', { exact: true }).waitFor();
  await tab.getByRole('button', { name: 'Language', exact: true }).click();
  if (process.env.JENZI_TEST_SCRATCH_ROOT) await tab.screenshot({ path: join(process.env.JENZI_TEST_SCRATCH_ROOT, 'settings.png') });
});
