import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { createPortPlan } from '../server/port-plan.ts';
import { actionFixture } from './action-fixture.mjs';

test('top bar color mode toggles the visible scheme, syncs Appearance, and survives reload', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  const portPlan = createPortPlan(Number(process.env.JENZI_PORT ?? 5564), process.env.JENZI_PORT_RANGE ?? '5560-5569');
  const { page, call } = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { portPlan } });
  const tab = await page('/', { waitUntil: 'commit' });
  await tab.emulateMedia({ colorScheme: 'light' });
  const controls = tab.getByRole('group', { name: 'App controls' });
  const switchTo = mode => controls.getByRole('button', { name: `Switch to ${mode} mode`, exact: true });
  const scheme = mode => tab.waitForFunction(mode => document.documentElement.dataset.colorScheme === mode, mode, { timeout: 12_000 });
  const choice = name => tab.getByRole('radiogroup', { name: 'Color mode' }).getByRole('radio', { name, exact: true });
  const shots = process.env.JENZI_MODE_TOGGLE_SHOTS;

  async function capture(mode) {
    if (!shots) return;
    await mkdir(shots, { recursive: true });
    await tab.mouse.move(0, 0);
    const { y, height } = await tab.locator('.jini-admin-topbar').boundingBox();
    await tab.screenshot({ path: join(shots, `topbar-${mode}.png`),
      clip: { x: 0, y: 0, width: tab.viewportSize().width, height: Math.ceil(y + height) } });
  }

  async function persist(mode, action) {
    const [response] = await Promise.all([tab.waitForResponse(response => {
      const request = response.request();
      if (request.method() !== 'POST' || !response.url().endsWith('/api/tools/call')) return false;
      const { tool, input } = request.postDataJSON();
      return tool === 'appearance.set' && input.mode === mode;
    }, { timeout: 12_000 }), action()]);
    assert.equal(response.status(), 200, `Appearance did not save ${mode}`);
  }

  await controls.getByRole('button', { name: 'Settings', exact: true }).waitFor();
  await scheme('light');
  assert.equal((await call('appearance.get', {})).mode, 'system');
  assert.equal(await switchTo('dark').count(), 1, 'The top bar has no Switch to dark mode button');
  assert.equal(await switchTo('dark').getAttribute('title'), 'Switch to dark mode');
  await switchTo('dark').locator('.ri-moon-line').waitFor();
  await capture('light');

  await persist('dark', () => switchTo('dark').click());
  await scheme('dark');
  await switchTo('light').locator('.ri-sun-line').waitFor();
  assert.equal(await switchTo('light').getAttribute('title'), 'Switch to light mode');
  await capture('dark');

  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  await nav.getByRole('link', { name: 'Appearance', exact: true }).click();
  await choice('Dark').waitFor();
  assert.ok(await choice('Dark').isChecked(), 'Appearance did not pick up the top-bar change');

  await persist('light', () => switchTo('light').click());
  await scheme('light');
  assert.ok(await choice('Light').isChecked(), 'Appearance did not update while open');

  await persist('system', () => choice('System').check());
  await tab.emulateMedia({ colorScheme: 'dark' });
  await scheme('dark');
  await persist('light', () => switchTo('light').click());
  await scheme('light');
  assert.ok(await choice('Light').isChecked(), 'The toggle did not leave System for the opposite scheme');
  assert.equal((await call('appearance.get', {})).mode, 'light');

  await tab.reload({ waitUntil: 'commit' });
  await scheme('light');
  await switchTo('dark').waitFor();
  await choice('Light').waitFor();
  assert.ok(await choice('Light').isChecked(), 'The explicit choice did not survive reload with a dark system scheme');
});
