import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { shellWindow } from '../server/browser-session.mjs';
import { casePage } from './browser.mjs';

test('shell e2e launches Chromium from its own declared Playwright dependency', async (t) => {
  const { devDependencies } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(devDependencies.playwright, 'Jenzi shell must declare Playwright instead of borrowing another repo installation');
  const [page, isolated] = await Promise.all([casePage(t), casePage(t)]);
  await page.goto('data:text/html,<h1>Jenzi test browser</h1>');
  assert.equal(await page.locator('h1').textContent(), 'Jenzi test browser');
  assert.equal(page.context().browser(), isolated.context().browser());
  const cookie = { name: 'case', value: 'first', url: 'https://jenzi-fixture.invalid/' };
  await page.context().addCookies([cookie]);
  assert.equal((await page.context().cookies(cookie.url))[0]?.value, cookie.value);
  assert.deepEqual(await isolated.context().cookies(cookie.url), []);
});

test('the Jenzi page follows the window size and screen scale', async (t) => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM, args: ['--force-device-scale-factor=2'] });
  t.after(() => browser.close());
  const context = await browser.newContext(shellWindow);
  const page = await context.newPage();
  await page.setContent('<h1>Jenzi</h1>');
  assert.equal(await page.evaluate(() => devicePixelRatio), 2);

  const session = await context.newCDPSession(page);
  const { windowId, bounds } = await session.send('Browser.getWindowForTarget');
  const before = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await session.send('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width + 160, height: bounds.height + 100 } });
  await page.waitForFunction(({ width, height }) => innerWidth > width && innerHeight > height, before, { timeout: 5000 });
  assert.equal(await page.evaluate(() => devicePixelRatio), 2);
});
