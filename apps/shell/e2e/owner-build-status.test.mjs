import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { unseal } from './action-fixture.mjs';

/** Records what the status line and the page did, so a missing message says whether it was cleared, hidden or never set. */
async function recordStatus(page) {
  const events = [];
  const started = Date.now();
  const note = text => events.push(`+${Date.now() - started}ms ${text}`);
  await page.exposeFunction('noteStatus', note);
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) note('address ' + new URL(frame.url()).search); });
  page.on('pageerror', error => note('page error ' + error.message));
  page.on('request', request => { if (request.url().endsWith('/api/tools/call')) note('call ' + request.postDataJSON()?.tool); });
  page.on('requestfailed', request => note('failed ' + new URL(request.url()).pathname + ' ' + request.failure()?.errorText));
  await page.addInitScript(() => {
    let last;
    new MutationObserver(() => {
      const status = document.querySelector('.build-status');
      const box = status?.getBoundingClientRect();
      const now = JSON.stringify({ workspace: Boolean(document.querySelector('.workspace-page')),
        tab: document.querySelector('[role="tab"][aria-selected="true"]')?.textContent, status: status?.textContent,
        size: box && [Math.round(box.width), Math.round(box.height)],
        alerts: [...document.querySelectorAll('[role="alert"]')].map(alert => alert.textContent) });
      if (now !== last) { last = now; void window.noteStatus(now); }
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  return events;
}

// Codex verify (slice 1, round 2): after Run build, a Mobile app with source told the owner "No files to preview yet."
// The agent is told Mobile code is not compiled until the phone preview starts. The owner must see the same.
// TEMPORARY: repeated to catch an intermittent failure; removed before merge.
for (let round = 1; round <= 14; round += 1) test(`round ${round}: ` + 'Run build tells the owner what a Mobile app build actually checked', { timeout: 60_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-owner-build-'));
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        await unseal(data);
        await rm(data, { recursive: true, force: true });
      }
    }
  });
  shell = await startShell({ defaultDataDir: data });
  const response = await fetch(shell.url + '/api/tools/call', {
    method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'apps.create', input: { name: 'Pocket Steps', platform: 'expo' } }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  const { id } = await response.json();
  // Source written the way a native editor would, so no Expo SDK is needed to save it.
  const src = join(data, id, 'files/src');
  await mkdir(src, { recursive: true });
  await writeFile(join(src, 'App.tsx'), "import { Text } from 'react-native';\nexport default function App() { return <Text>Steps</Text>; }\n");
  await writeFile(join(src, 'hooks.ts'), 'export function useSteps() { return 0; }\n');

  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
  await bindShellSession(page.context(), shell);
  page.setDefaultTimeout(20_000);
  const events = await recordStatus(page);
  // A Mobile build has no web artifact (no Expo web export), so build, refresh and render all answer artifact null.
  // Keep the phone preview off: this check is only about the status line.
  await page.route('**/api/tools/call', (route) => {
    const { tool } = route.request().postDataJSON();
    if (tool === 'workspace.phone_preview') return route.abort();
    if (!['workspace.preview', 'workspace.build', 'workspace.refresh_preview'].includes(tool)) return route.fallback();
    return route.fulfill({ json: { artifact: null } });
  });
  await page.goto(`${shell.url}/workspace?app=${id}&tab=code`, { waitUntil: 'commit' });
  const status = page.locator('.build-status');
  for (const action of ['Run build', 'Refresh preview']) {
    // Refresh preview is in the Preview tab's toolbar.
    if (action === 'Refresh preview') await page.getByRole('tab', { name: 'Preview', exact: true }).click();
    await page.getByRole('button', { name: action, exact: true }).click();
    await status.getByText(/not compiled until the phone preview starts/).waitFor().catch(error => {
      console.log(`build status trace (${action}):\n` + events.join('\n'));
      throw error;
    });
    assert.doesNotMatch(await status.innerText(), /No files to preview yet/, `${action} must not say a Mobile app with source has no files`);
  }
});
