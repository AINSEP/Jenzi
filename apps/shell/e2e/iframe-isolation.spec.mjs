import assert from 'node:assert/strict';
import test from 'node:test';
import { openPluginsApp } from './plugins-app.mjs';

test('an enabled plugin runs in the Jini sandbox and only declared actions work', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t);
  const tab = await app.page('/plugins', { waitUntil: 'commit' });
  await tab.getByRole('navigation', { name: 'Jenzi navigation' }).waitFor();
  const installed = await app.call('plugins.install', { path: app.folder });
  assert.equal(installed.enabled, false);
  await app.call('plugins.enable', { id: 'probe-widget' });
  await tab.reload({ waitUntil: 'commit' });
  try { await tab.getByRole('button', { name: /Inspect.*Probe widget/ }).click({ timeout: 12_000 }); }
  catch (error) {
    t.diagnostic(await tab.locator('main').innerText({ timeout: 2000 }).catch(() => '<no main>'));
    throw error;
  }
  const frame = tab.locator('iframe[title="Probe"]');
  await frame.waitFor();
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
  const probe = tab.frameLocator('iframe[title="Probe"]').locator('#probe');
  await probe.filter({ hasText: /undeclared/ }).waitFor();
  assert.deepEqual(JSON.parse(await probe.innerText()), { ping: 'pong', undeclared: 'action-undeclared' });
});
