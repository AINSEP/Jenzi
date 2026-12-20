import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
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
