import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveHandleSelector } from '@jini-ai/core/agent-handles';
import { actionFixture } from './action-fixture.mjs';

async function exerciseStrip(page, label, count, missing) {
  const strip = page.getByRole('tablist', { name: label, exact: true });
  const tabs = strip.getByRole('tab');
  await tabs.nth(count - 1).waitFor();
  assert.equal(await tabs.count(), count);
  for (const tab of await tabs.all()) {
    const handle = await tab.getAttribute('data-agent-element');
    if (!handle) missing.push([label, await tab.innerText()]);
    const target = handle ? page.locator(resolveHandleSelector({ handle })) : tab;
    assert.equal(await target.count(), 1, handle ?? label);
    await target.press('Enter');
    await page.waitForFunction(element => element.getAttribute('aria-selected') === 'true', await tab.elementHandle());
  }
}

test('shell and feature tabs publish unique targets that select their panels', { timeout: 240_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true });
  const app = await fx.call('apps.create', { name: 'Tab project', platform: 'linked' });
  const page = await fx.page('/settings', { timeout: 120_000 });
  const missing = [];
  const visit = path => page.goto(fx.url + path, { waitUntil: 'commit' });
  await exerciseStrip(page, 'Settings sections', 4, missing);
  await page.reload({ waitUntil: 'commit' });
  await page.getByRole('tab', { name: 'About', selected: true }).waitFor();
  for (const [path, label] of [['/appearance', 'Appearance sections'], ['/plugins', 'Plugin sections'],
    ['/agent-plugins', 'Agent plugin sections']]) {
    await visit(path);
    await exerciseStrip(page, label, 3, missing);
  }
  await visit('/workspace?app=' + app.id);
  await exerciseStrip(page, 'Workbench views', 3, missing);
  await exerciseStrip(page, 'Preview face', 2, missing);
  await visit('/expo?app=' + app.id);
  await exerciseStrip(page, 'Expo tools', 6, missing);
  await exerciseStrip(page, 'Sidebar sections', 2, missing);
  assert.deepEqual(missing, []);
});
