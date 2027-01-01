import assert from 'node:assert/strict';
import { unsealDirs } from './sealed-guidance.mjs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startShell } from '../server/start.mjs';
import { bindShellSession } from '../server/browser-session.mjs';
import { newCase } from './browser.mjs';

test('a failed browser status request records one incident and retries in place', { timeout: 90_000 }, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'browser-recovery-'));
  const shell = await startShell({ defaultDataDir: dataDir, agyConfigHome: dataDir });
  t.after(async () => {
    await shell.close();
    await unsealDirs({ root: dataDir });
    await rm(dataDir, { recursive: true, force: true });
  });
  const context = await newCase();
  t.after(() => context.close());
  await bindShellSession(context, shell);
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.setBlockedURLs', { urls: ['*system/observability-status*'] });
  await page.goto(shell.url + '/observability', { waitUntil: 'domcontentloaded' });
  const retry = page.getByRole('region', { name: 'Observability Overview' }).getByRole('button', { name: 'Try again' });
  await retry.waitFor({ timeout: 50_000 });
  await session.send('Network.setBlockedURLs', { urls: [] });
  await Promise.all([page.waitForResponse(r => r.url().includes('system/observability-status') && r.ok()), retry.click()]);
  await retry.waitFor({ state: 'hidden' });
  const text = await readFile(join(dataDir, 'observability', 'incidents.jsonl'), 'utf8');
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows.length, 1);
  assert.match(rows[0].message, /request/i);
  assert.match(rows[0].traceId, /^[a-f0-9]{32}$/);
});
