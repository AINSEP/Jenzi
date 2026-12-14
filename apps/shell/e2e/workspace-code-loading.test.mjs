import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { unseal } from './action-fixture.mjs';

// Owner 12-14: the Code tab said "No files yet / Generated files appear here" for an app that has files, while it was still reading them.
test('The Code tab says it is loading, not "No files yet", while the source is still being read', { timeout: 90_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-code-loading-'));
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
    body: JSON.stringify({ tool: 'apps.create', input: { name: 'Loading Files', platform: 'react' } }),
  });
  assert.equal(response.status, 200);
  const { id } = await response.json();
  const target = join(data, id, 'files', 'src/App.jsx');
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, 'export default function App() { return <h1>Hello</h1>; }\n');

  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
  await bindShellSession(page.context(), shell);
  page.setDefaultTimeout(20_000);
  const held = Promise.withResolvers();
  const entered = Promise.withResolvers();
  await page.route('**/api/tools/call', async route => {
    if (route.request().postDataJSON()?.tool !== 'workspace.read_source') return route.fallback();
    entered.resolve();
    await held.promise;
    return route.fallback();
  });
  await page.goto(`${shell.url}/workspace?app=${id}&tab=code`);
  await entered.promise;
  const files = page.getByRole('region', { name: 'Project files' });
  await files.getByText('Loading files…').waitFor();
  assert.equal(await page.getByText('No files yet').count(), 0, 'A pane that is still reading must not claim there are no files');
  assert.equal(await page.getByText('Generated files appear here.').count(), 0, 'The empty-pane hint must wait for the read to finish');
  held.resolve();
  await files.getByRole('button', { name: /App\.jsx/ }).waitFor();
  assert.equal(await page.getByText('Loading files…').count(), 0);
});
