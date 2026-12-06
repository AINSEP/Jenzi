import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errors } from 'playwright';
import { actionFixture } from './action-fixture.mjs';

test('Design screen and nearby canvas do not expose internal URLs on hover', { timeout: 90_000 }, async t => {
  const { call, page } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await call('apps.create', { name: 'Design tooltip fixture', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Tooltip board' });
  const title = 'Trail overview';
  await call('design.screen.add', { id, boardId, title, frame: 'phone', html: '<h1>Trail preview</h1>' });

  const tab = await page('/design?app=' + id + '&board=' + boardId);
  const canvas = tab.locator('.design-canvas');
  const screen = canvas.locator('.design-screen').filter({ has: tab.getByText(title, { exact: true }) });
  await screen.frameLocator('iframe[title="Trail overview"]').getByRole('heading', { name: 'Trail preview' })
    .waitFor({ state: 'visible', timeout: 15_000 });
  await canvas.getByRole('button', { name: 'Fit board', exact: true }).click();
  const bounds = await screen.boundingBox();
  assert.ok(bounds, 'The screen must be visible before hovering');

  // Excalidraw can append tooltips to the document body, outside the canvas.
  const leak = tab.getByText(/about:blank/i)
    .or(tab.locator('[title*="about:blank" i], [aria-label*="about:blank" i], a[href*="about:blank" i]'))
    .filter({ visible: true }).first();
  const leaks = [];
  for (const [area, x, y] of [
    ['screen center', bounds.x + bounds.width / 2, bounds.y + bounds.height / 2],
    ['above the top-right corner', bounds.x + bounds.width - 2, bounds.y - 12],
  ]) {
    // Leave the previous hover target before testing the next one.
    await tab.mouse.move(0, 0);
    await tab.mouse.move(x, y);
    try {
      // Allow for Excalidraw's delayed hover tooltip (300 ms).
      await leak.waitFor({ state: 'visible', timeout: 750 });
    } catch (error) {
      if (!(error instanceof errors.TimeoutError)) throw error;
      continue;
    }
    leaks.push(await leak.evaluate((node, area) =>
      `${area}: ${node.getAttribute('title') ?? node.getAttribute('aria-label') ?? node.textContent ?? node.getAttribute('href')}`, area));
  }
  assert.deepEqual(leaks, [], 'Design hover exposed an internal about:blank URL');
});
