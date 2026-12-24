import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { pressWhenEnabled } from './fixtures/press-when-enabled.mjs';

test('a repaired preview clears the failed Run build alert', { timeout: 45_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-preview-recovery-'));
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
    body: JSON.stringify({ tool: 'apps.create', input: { name: 'Preview recovery', platform: 'react' } }),
  });
  assert.equal(response.status, 200);
  const { id } = await response.json();
  const source = join(data, id, 'files', 'src');
  const entry = join(source, 'main.jsx');
  await mkdir(source, { recursive: true });
  const app = (label) => `import React from 'react'; import { createRoot } from 'react-dom/client'; createRoot(document.getElementById('root')).render(<h1>${label}</h1>);`;
  await writeFile(entry, app('Before the break'));

  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage();
  await bindShellSession(page.context(), shell);
  const preview = page.frameLocator('iframe[title="React app preview"]');
  const oldError = /Unsupported import: \.\/missing-for-recovery/;
  await page.goto(`${shell.url}/workspace?app=${id}`);
  await preview.getByRole('heading', { name: 'Before the break' }).waitFor({ timeout: 12_000 });
  await page.getByRole('tab', { name: 'Code' }).click();
  await page.getByRole('textbox', { name: 'Editor for src/main.jsx' }).fill(`import './missing-for-recovery';\n${app('Broken')}`);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Saved src/main.jsx.' }).waitFor();
  const [build] = await Promise.all([
    page.waitForResponse((result) => result.url().endsWith('/api/tools/call') && result.request().postDataJSON()?.tool === 'workspace.build'),
    pressWhenEnabled(page.getByRole('button', { name: 'Run build' })),
  ]);
  assert.equal(build.ok(), false, 'Run build must actually reject the broken source');
  assert.match(await build.text(), oldError);
  await page.getByRole('alert').filter({ hasText: oldError }).first().waitFor();
  await page.getByRole('tabpanel', { name: 'Preview' }).getByRole('alert').filter({ hasText: oldError }).waitFor();
  await preview.getByRole('heading', { name: 'Before the break' }).waitFor();

  // The native file change is how a CLI agent can repair a broken project.
  await writeFile(entry, app('After the repair'));
  await preview.getByRole('heading', { name: 'After the repair' }).waitFor({ timeout: 12_000 });
  const remaining = await page.getByRole('alert').filter({ hasText: oldError }).allTextContents();
  assert.deepEqual(remaining, [], 'A successful preview must not show the old Run build error');
});
