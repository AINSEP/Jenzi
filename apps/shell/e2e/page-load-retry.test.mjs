import assert from 'node:assert/strict';
import test from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('blocked settings, Secrets and app plugin reads can recover in place', { timeout: 140_000 }, async t => {
  const { page, call, url } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const app = await call('apps.create', { name: 'Retry fixture', platform: 'react' });
  await call('secrets.save', { name: 'RETRY_FIXTURE', value: 'fixture-value' });
  const tab = await page('/');
  const blocked = new Set();
  await tab.route('**/api/tools/call', route => {
    const { tool } = route.request().postDataJSON();
    return blocked.has(tool) ? route.abort() : route.fallback();
  });
  await tab.route('**/api/ai-providers/settings', route => blocked.has('execution') ? route.abort() : route.fallback());
  const retry = area => area.getByRole('button', { name: 'Try again', exact: true });
  const visible = { timeout: 10_000 };
  const settings = '/settings?tab=agents';
  for (const [tool, section, recovered] of [
    ['settings.local_access.session', 'Local access', area => area.getByRole('button', { name: 'Lock local access' })],
    ['settings.chat_edits.get', 'Chat permissions', area => area.getByRole('switch', { name: 'Jenzi-wide chat can edit apps' })],
  ]) {
    blocked.add(tool);
    await tab.goto(url + settings, { waitUntil: 'domcontentloaded' });
    const area = tab.getByRole('region', { name: section, exact: true });
    await retry(area).waitFor(visible);
    blocked.delete(tool);
    await retry(area).click();
    await recovered(area).waitFor(visible);
    await retry(area).waitFor({ state: 'hidden' });
  }

  blocked.add('execution');
  await tab.goto(url + settings, { waitUntil: 'domcontentloaded' });
  await retry(tab).waitFor(visible);
  blocked.delete('execution');
  const readExecution = tab.waitForResponse(response => response.url() === url + '/api/ai-providers/settings' && response.ok());
  await retry(tab).click();
  await readExecution;
  await retry(tab).waitFor({ state: 'hidden' });

  blocked.add('secrets.list');
  await tab.goto(url + '/secrets', { waitUntil: 'domcontentloaded' });
  await retry(tab).waitFor(visible);
  blocked.delete('secrets.list');
  await retry(tab).click();
  await tab.getByRole('rowheader', { name: 'RETRY_FIXTURE', exact: true }).waitFor(visible);
  await retry(tab).waitFor({ state: 'hidden' });

  blocked.add('agent_plugins.list');
  await tab.goto(url + '/app-admin?app=' + app.slug + '&section=settings', { waitUntil: 'domcontentloaded' });
  const plugins = tab.getByRole('region', { name: 'Agent plugins', exact: true });
  await retry(plugins).waitFor(visible);
  blocked.delete('agent_plugins.list');
  await retry(plugins).click();
  const plugin = plugins.getByRole('switch').first();
  await plugin.waitFor(visible);
  const name = await plugin.getAttribute('aria-label');
  blocked.add('agent_plugins.list');
  await tab.evaluate(() => dispatchEvent(new Event('jenzi:plugins-refresh')));
  await retry(plugins).waitFor(visible);
  assert.equal(await plugin.getAttribute('aria-label'), name, 'The prior plugin row stays visible during a failed refresh');
  blocked.delete('agent_plugins.list');
  await retry(plugins).click();
  await retry(plugins).waitFor({ state: 'hidden' });
});
