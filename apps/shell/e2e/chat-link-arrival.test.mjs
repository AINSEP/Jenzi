import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('a chat link rings the page it lands on, even when that page is already open', async (t) => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const css = await readFile(new URL('../src/styles/shell.css', import.meta.url), 'utf8');
  const script = await readFile(new URL('../src/shared/chat-arrival.mjs', import.meta.url), 'utf8');
  // The links do nothing here, which is what a link to the open page looks like.
  await page.setContent(`<style>:root{--jini-accent:#e8741a}</style><style>${css}</style>
    <main class="jini-admin-content">Design canvas</main>
    <aside class="admin-chat-dock">
      <a href="/design?board=1" onclick="return false">Liquid glass board</a>
      <a href="https://example.com/" onclick="return false">Elsewhere</a>
    </aside>`);
  await page.addScriptTag({ content: `${script.replaceAll('export ', '')}\nringPageOnChatLink(document);` });
  const ring = () => page.locator('main').evaluate(main => getComputedStyle(main).outlineStyle);

  await page.getByText('Elsewhere').click();
  await page.waitForTimeout(100);
  assert.equal(await ring(), 'none', 'a link that leaves Jenzi does not ring the page');

  await page.getByText('Liquid glass board').click();
  await page.locator('main[data-arrived]').waitFor();
  assert.equal(await ring(), 'solid');
  await page.locator('main[data-arrived]').waitFor({ state: 'detached' });
});
