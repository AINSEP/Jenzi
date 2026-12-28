import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;

test('An earlier appearance save cannot repaint over newer theme and font picks', { timeout: 60_000 }, async t => {
  const { page, call } = await actionFixture(t, { scratchRoot });
  await call('appearance.set', { theme: 'classic', font: 'manrope' });
  const tab = await page('/appearance');
  const choice = (group, name) => tab.getByRole('radiogroup', { name: group, includeHidden: true })
    .getByRole('radio', { name, exact: true, includeHidden: true });
  const openTab = name => tab.getByRole('tab', { name, exact: true }).click();
  const cached = (theme, font) => tab.waitForFunction(([theme, font]) => {
    const saved = JSON.parse(localStorage.getItem('jenzi-appearance'));
    return saved?.theme === theme && saved.font === font;
  }, [theme, font], { timeout: 8000 });
  await cached('classic', 'manrope');
  const glide = choice('Themes', 'Glide');
  const mono = choice('Themes', 'Mono');
  const font = choice('Font', 'Theme default');
  const assertLatest = async () => {
    assert.ok(await font.isChecked(), 'Saving the theme undid the newer font');
    assert.ok(await mono.isChecked(), 'Saving an earlier choice undid the newer theme');
    assert.equal(await tab.evaluate(() => document.documentElement.dataset.jenziTheme), 'mono');
    assert.equal(await tab.evaluate(() => document.documentElement.style.getPropertyValue('--font-ui')), '');
  };
  // Gate the real requests independently. Only confirmed settings belong in the shared cache.
  const gates = new Map(['glide', 'theme', 'mono'].map(key => [key, Promise.withResolvers()]));
  await tab.route('**/api/tools/call', async route => {
    const { tool, input } = route.request().postDataJSON();
    if (tool === 'appearance.set') await gates.get(input.theme ?? input.font)?.promise;
    await route.fallback();
  });
  try {
    await openTab('Themes');
    await glide.check();
    await openTab('UI');
    await font.check();
    await openTab('Themes');
    await mono.check();
    await assertLatest();
    gates.get('glide').resolve();
    await cached('glide', 'manrope');
    await assertLatest();
    gates.get('theme').resolve();
    await cached('glide', 'theme');
    await assertLatest();
    gates.get('mono').resolve();
    await cached('mono', 'theme');
    await assertLatest();
    const persisted = await call('appearance.get', {});
    assert.deepEqual([persisted.theme, persisted.font], ['mono', 'theme']);
  } finally {
    for (const gate of gates.values()) gate.resolve();
  }
});

test('A failed appearance save resyncs without undoing the next choice', { timeout: 60_000 }, async t => {
  const { page, call } = await actionFixture(t, { scratchRoot });
  await call('appearance.set', { theme: 'classic', font: 'manrope' });
  const tab = await page('/appearance');
  const choice = name => tab.getByRole('radio', { name, exact: true });
  const openTab = name => tab.getByRole('tab', { name, exact: true }).click();
  await tab.getByRole('radio', { name: 'Manrope', checked: true }).waitFor();
  const failed = Promise.withResolvers();
  const next = Promise.withResolvers();
  await tab.route('**/api/tools/call', async route => {
    const { tool, input } = route.request().postDataJSON();
    if (tool === 'appearance.set' && input.theme === 'glide') {
      await failed.promise;
      return route.fulfill({ status: 400, json: { error: 'Fixture theme save failed' } });
    }
    if (tool === 'appearance.set' && input.font === 'theme') await next.promise;
    return route.fallback();
  });
  try {
    await openTab('Themes');
    await choice('Glide').check();
    await openTab('UI');
    await choice('Theme default').check();
    failed.resolve();
    await tab.getByText('Fixture theme save failed').waitFor();
    await openTab('Themes');
    await tab.getByRole('radio', { name: 'Classic', checked: true }).waitFor();
    await openTab('UI');
    assert.ok(await choice('Theme default').isChecked(), 'Recovery discarded a later font choice');
    next.resolve();
    await tab.waitForFunction(() => JSON.parse(localStorage.getItem('jenzi-appearance'))?.font === 'theme');
    const saved = await call('appearance.get', {});
    assert.deepEqual([saved.theme, saved.font], ['classic', 'theme']);
  } finally {
    failed.resolve();
    next.resolve();
  }
});

test('Appearance choices move focus with arrows and a failed settings read is announced', { timeout: 60_000 }, async t => {
  const { page } = await actionFixture(t, { scratchRoot });
  const tab = await page('/appearance');
  let failures = 0;
  await tab.route('**/api/tools/call', async route => {
    if (route.request().postDataJSON().tool !== 'appearance.get' || failures) return route.fallback();
    failures++;
    await route.fulfill({ status: 500, json: { error: 'Settings disk is unavailable' } });
  });
  await tab.reload();
  const modes = tab.getByRole('radiogroup', { name: 'Color mode' });
  const alert = tab.getByRole('alert').filter({ hasText: 'could not read your appearance settings' });
  await alert.waitFor({ timeout: 8000 });
  assert.equal(failures, 1);
  assert.equal(await alert.count(), 1);
  await modes.getByRole('radio', { checked: true }).focus();
  const seen = [await tab.evaluate(() => document.activeElement.getAttribute('aria-label'))];
  for (let step = 0; step < 3; step++) {
    await tab.keyboard.press('ArrowRight');
    const now = await tab.evaluate(() => [document.activeElement.getAttribute('aria-label'), document.activeElement.checked]);
    assert.equal(now[1], true, 'The arrow moved focus without choosing');
    assert.notEqual(now[0], seen.at(-1), 'The arrow did not move focus');
    seen.push(now[0]);
  }
  assert.equal(new Set(seen).size, 3, 'Arrows did not reach every color mode: ' + seen);
});
