import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { profileGuidance, unsealDirs } from './sealed-guidance.mjs';
import { startShell } from '../server/start.mjs';
import { testBrowser } from './browser.mjs';

test('the selected browser creates a Web + Expo app and renders Preview', { timeout: 150_000 }, async (t) => {
  const browser = testBrowser();
  const expected = process.env.JENZI_E2E_BROWSER || 'playwright';
  assert.equal(browser.kind, expected, `JENZI_E2E_BROWSER=${expected} must use that browser lane`);

  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-browser-preview-'));
  process.env.JENZI_SHELL_DATA_DIR = scratch;
  let shell;
  t.after(async () => {
    try { await shell?.close(); }
    finally {
      await unsealDirs({ root: profileGuidance({ profile: scratch }) });
      await rm(scratch, { recursive: true, force: true });
    }
  });
  const port = Number(process.env.JENZI_PORT ?? 5418);
  const linkedPort = port + 1;
  shell = await startShell({ defaultDataDir: scratch, host: '::1', port,
    linkedPreview: { staticHost: '::1', staticPort: linkedPort, apiHost: '127.0.0.1', apiPort: linkedPort } });
  // The browser's after hook runs before profile cleanup, even if shell shutdown or rm fails.
  await t.test('open both faces', async browserTest => {
    const page = await browser.open(browserTest, `${shell.url}/apps`, shell);
    await page.click('button', 'New app');
    await page.fill('App name', 'AINSEP scratch preview');
    await page.click('radio', 'Web + Expo');
    await page.click('button', 'Create app');
    await page.click('tab', 'Preview');
    // A linked app's preview has loaded once the toolbar offers its phone simulator command.
    await page.see('Run on device', 100_000);
    // Both opens on its Web face. The Phone face holds the QR panel.
    await page.click('tab', 'Phone');
    await page.see('Preview on your phone');
  });

  const response = await fetch(`${shell.url}/api/tools/call`, { method: 'POST',
    headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'apps.list', input: {} }) });
  assert.equal(response.status, 200);
  const apps = await response.json();
  assert.equal(apps.length, 1);
  assert.equal(apps[0].name, 'AINSEP scratch preview');
  assert.equal(apps[0].platform, 'linked');
});
