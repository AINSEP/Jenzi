import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bindShellSession } from '../server/browser-session.mjs';
import { startShell } from '../server/start.mjs';
import { unseal } from './action-fixture.mjs';
import { launchChromium } from './chromium.mjs';

test('the phone panel shows the code and reason of a refused check, with a retry', { timeout: 90_000 }, async t => {
  const data = await mkdtemp(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'jenzi-expo-refusal-'));
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally { try { await shell?.close(); } finally { await unseal(data); await rm(data, { recursive: true, force: true }); } }
  });
  shell = await startShell({ defaultDataDir: data });
  const created = await fetch(shell.url + '/api/tools/call', {
    method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'apps.create', input: { name: 'Expo Only', platform: 'expo' } }),
  });
  assert.equal(created.status, 200);
  browser = await launchChromium();
  const page = await browser.newPage();
  await bindShellSession(page.context(), shell);
  let checks = 0;
  await page.route('**/api/tools/call', route => {
    const { tool } = route.request().postDataJSON();
    if (tool === 'workspace.preview') return route.fulfill({ json: { artifact: null, needsExpoSdk: true } });
    if (tool !== 'workspace.expo_download') return route.fallback();
    checks++;
    return route.fulfill({ status: 409, json: { error: 'Expo downloads are paused.', code: 'EXPO_PAUSED' } });
  });
  await page.goto(shell.url + '/expo?app=expo-only');
  await page.getByText('Expo downloads are paused. [EXPO_PAUSED]', { exact: true }).waitFor({ timeout: 30_000 });
  const before = checks;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.getByText('Expo downloads are paused. [EXPO_PAUSED]', { exact: true }).waitFor();
  assert.ok(checks > before, 'Try again asked again');
  assert.equal(await page.getByRole('img', { name: 'Phone preview QR code' }).count(), 0);
});
