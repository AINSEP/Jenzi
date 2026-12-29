import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { CHAT_PANE_STYLES } from '../node_modules/@jini-ai/chat/dist/react/features/chat-pane/styles.js';

test('a notice under a reply does not squeeze the app link beside it', async (t) => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const jenzi = await readFile(new URL('../src/styles/assistant.css', import.meta.url), 'utf8');
  await page.setContent(`<style>${CHAT_PANE_STYLES}</style><style>${jenzi}</style>
    <div class="admin-chat-dock" style="width:334px"><div class="jini-message-actions">
      <a class="jenzi-app-link" href="#">Open Demo UI · Design</a>
      <div class="jenzi-chat-retry"><span>Switched on Design Taste.</span><button style="width:80px">Switch off</button></div>
    </div></div>`);
  const link = await page.locator('.jenzi-app-link').boundingBox();
  const notice = await page.locator('.jenzi-chat-retry').boundingBox();
  assert.ok(link.height < 30, `the link wrapped to ${link.height}px`);
  assert.ok(notice.y >= link.y + link.height, 'the notice sits under the link');
});
