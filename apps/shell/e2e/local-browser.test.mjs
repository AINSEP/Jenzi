import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { shellWindow } from '../server/browser-session.mjs';

test('shell e2e launches Chromium from its own declared Playwright dependency', async (t) => {
  const { devDependencies } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(devDependencies.playwright, 'Jenzi shell must declare Playwright instead of borrowing another repo installation');
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto('data:text/html,<h1>Jenzi test browser</h1>');
  assert.equal(await page.locator('h1').textContent(), 'Jenzi test browser');
});

test('the Jenzi window keeps the sharpness of the screen it is on', async (t) => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM, args: ['--force-device-scale-factor=2'] });
  t.after(() => browser.close());
  const page = await (await browser.newContext(shellWindow)).newPage();
  await page.goto('data:text/html,<h1>Jenzi</h1>');
  assert.equal(await page.evaluate(() => devicePixelRatio), 2);
});
