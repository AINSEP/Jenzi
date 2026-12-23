import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { unseal } from './action-fixture.mjs';

// Codex verify (slice 1, round 2): after Run build, a Mobile app with source told the owner "No files to preview yet."
// The agent is told Mobile code is not compiled until the phone preview starts. The owner must see the same.
test('Run build tells the owner what a Mobile app build actually checked', { timeout: 60_000 }, async (t) => {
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
    await status.getByText(/not compiled until the phone preview starts/).waitFor();
    assert.doesNotMatch(await status.innerText(), /No files to preview yet/, `${action} must not say a Mobile app with source has no files`);
  }
});
