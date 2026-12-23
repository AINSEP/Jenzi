import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';

test('a preview request that never answers leaves a way to retry', { timeout: 60_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-preview-stalled-'));
  const previousEnv = { port: process.env.JENZI_PORT, data: process.env.JENZI_SHELL_DATA_DIR };
  process.env.JENZI_PORT = '5417';
  process.env.JENZI_SHELL_DATA_DIR = data;
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); } finally {
      try { await shell?.close(); } finally {
        for (const [key, value] of Object.entries({ JENZI_PORT: previousEnv.port, JENZI_SHELL_DATA_DIR: previousEnv.data })) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    }
  });
  shell = await startShell();
  const response = await fetch(shell.url + '/api/tools/call', {
    method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'apps.create', input: { name: 'Preview stalled', platform: 'react' } }),
  });
  assert.equal(response.status, 200);
  const { id } = await response.json();
  const source = join(data, id, 'files', 'src');
  await mkdir(source, { recursive: true });
  await writeFile(join(source, 'main.jsx'),
    `import React from 'react'; import { createRoot } from 'react-dom/client'; createRoot(document.getElementById('root')).render(<h1>Ready at last</h1>);`);

  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage();
  await bindShellSession(page.context(), shell);
  await page.clock.install();
  let hang = true;
  // A held request is neither answered nor failed, as when the connection to the server has stalled.
  await page.route('**/api/tools/call', (route) => {
    if (hang && route.request().postDataJSON()?.tool === 'workspace.preview') return;
    return route.fallback();
  });
  const asked = page.waitForRequest((request) => request.url().endsWith('/api/tools/call')
    && request.postDataJSON()?.tool === 'workspace.preview');
  await page.goto(`${shell.url}/workspace?app=${id}`);
  await asked;
  const build = page.getByRole('button', { name: 'Run build' });
  const refresh = page.getByRole('button', { name: 'Refresh preview' });
  assert.equal(await build.isDisabled(), true);
  assert.equal(await refresh.isDisabled(), true);

  // A late first change event starts a new request, and with it a new 30 s wait. It can land before a jump or
  // just after the retry appears, so look for the retry and the enabled buttons together.
  const retry = page.getByRole('button', { name: 'Try again' });
  const offered = async () => await retry.isVisible() && await build.isEnabled() && await refresh.isEnabled();
  let ready = await offered();
  for (let jump = 0; jump < 5 && !ready; jump++) {
    await page.clock.fastForward(31_000);
    for (const until = Date.now() + 3_000; !(ready = await offered()) && Date.now() < until;) await delay(50);
  }
  assert.equal(ready, true, 'Try again must be offered with Run build and Refresh preview enabled');

  hang = false;
  // A late change event can start a new request before the click and take the button away. That request
  // is no longer held, so the preview then loads by itself.
  await retry.click({ timeout: 5_000 }).catch(() => {});
  await page.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'Ready at last' }).waitFor({ timeout: 12_000 });
});
