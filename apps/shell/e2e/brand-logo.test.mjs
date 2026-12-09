import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { createPortPlan } from '../server/port-plan.ts';
import { actionFixture } from './action-fixture.mjs';

test('Jenzi sidebar shows its logo and swaps tiles with the active scheme', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  const portPlan = createPortPlan(Number(process.env.JENZI_PORT ?? 5555), '5550-5559');
  const { page } = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { portPlan } });
  const tab = await page('/appearance');
  await tab.emulateMedia({ colorScheme: 'light' });
  const modes = tab.getByRole('radiogroup', { name: 'Color mode' });
  const brand = tab.locator('.sidebar-brand');
  await brand.waitFor({ timeout: 20_000 });
  assert.equal(await brand.locator('img.brand-mark').count(), 1, 'Sidebar brand is missing the Jenzi logo image');
  assert.equal(await brand.locator('.ri-code-s-slash-line').count(), 0, 'Sidebar brand still contains the old code icon');
  const mark = brand.locator('img.brand-mark');
  const originalDocument = await tab.evaluateHandle(() => document);
  const choose = name => modes.getByRole('radio', { name, exact: true }).check();
  async function expectTile(scheme) {
    const tile = scheme === 'light' ? 'white' : 'black';
    await tab.waitForFunction(({ scheme, tile }) => {
      const img = document.querySelector('.sidebar-brand img.brand-mark');
      return document.documentElement.dataset.colorScheme === scheme && img?.complete
        && img.naturalWidth === 64 && new URL(img.currentSrc).pathname === `/brand/jenzi-mark-${tile}-64.png`;
    }, { scheme, tile }, { timeout: 12_000 });
    const { width, height } = await mark.boundingBox();
    assert.deepEqual({ width, height }, { width: 28, height: 28 });
  }

  const shots = process.env.JENZI_BRAND_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  await choose('Light');
  await expectTile('light');
  if (shots) await tab.screenshot({ path: join(shots, 'sidebar-light.png'), fullPage: true });
  await choose('Dark');
  await expectTile('dark'); // The browser still prefers light. Explicit app mode wins.
  if (shots) await tab.screenshot({ path: join(shots, 'sidebar-dark.png'), fullPage: true });

  await choose('System');
  for (const scheme of ['dark', 'light']) {
    await tab.emulateMedia({ colorScheme: scheme });
    await expectTile(scheme);
    const favicon = await tab.locator('link[rel="icon"]').evaluateAll(links =>
      links.filter(link => !link.media || matchMedia(link.media).matches).at(-1)?.href);
    const tile = scheme === 'light' ? 'white' : 'black';
    assert.equal(new URL(favicon).pathname, `/brand/jenzi-mark-${tile}-64.png`);
    assert.match((await tab.request.get(favicon)).headers()['content-type'], /^image\/png\b/);
  }
  assert.ok(await tab.evaluate(original => document === original, originalDocument), 'The logo switched by reloading the page');
});
