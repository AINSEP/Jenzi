import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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

test('a failed app or plugin list says so and offers Try again', { timeout: 150_000 }, async t => {
  const { page, call, url } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const app = await call('apps.create', { name: 'List retry', platform: 'react' });
  const tab = await page('/');
  const blocked = new Set();
  await tab.route('**/api/tools/call', route => blocked.has(route.request().postDataJSON().tool) ? route.abort() : route.fallback());
  const main = tab.getByRole('main');
  const retry = main.getByRole('button', { name: 'Try again', exact: true });
  for (const [route, tool] of [
    ['/workspace?app=' + app.slug, 'apps.list'], ['/design?app=' + app.slug, 'apps.list'], ['/secrets?app=' + app.slug, 'apps.list'],
    ['/plugins', 'plugins.list'], ['/agent-plugins', 'agent_plugins.list'],
  ]) {
    blocked.add(tool);
    await tab.goto(url + route, { waitUntil: 'domcontentloaded' });
    await retry.first().waitFor({ timeout: 10_000 }).catch(error => { throw new Error(route + ' offers no Try again', { cause: error }); });
    assert.equal(await main.getByText(/may have been moved to Trash|No plugins installed yet/).count(), 0, route + ' claims something it could not read');
    blocked.delete(tool);
    await retry.first().click();
    await retry.first().waitFor({ state: 'hidden', timeout: 10_000 });
  }
});

test('cards still being read say so instead of guessing', { timeout: 120_000 }, async t => {
  const { page, url } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const tab = await page('/');
  const held = [];
  let holding = true;
  const hold = async route => {
    if (holding) await new Promise(release => held.push(release));
    await route.fallback();
  };
  await tab.route('**/api/tools/call', route => /^(secrets\.|settings\.)/.test(route.request().postDataJSON().tool)
    ? hold(route) : route.fallback());
  await tab.goto(url + '/secrets', { waitUntil: 'domcontentloaded' });
  const main = tab.getByRole('main');
  await main.getByRole('heading', { name: 'GitHub token' }).first().waitFor();
  assert.equal(await main.getByText('Not saved yet').count(), 0, 'A token is called unsaved before the list was read');
  await main.getByRole('status').filter({ hasText: 'Loading…' }).first().waitFor({ timeout: 5000 });
  await tab.goto(url + '/settings?tab=agents', { waitUntil: 'domcontentloaded' });
  for (const name of ['Local access', 'Chat permissions']) {
    await tab.getByRole('region', { name, exact: true }).getByRole('status').filter({ hasText: 'Loading…' }).waitFor({ timeout: 5000 });
  }
  holding = false;
  for (const release of held) release();
  await tab.getByRole('button', { name: 'Lock local access', exact: true }).waitFor();
  await tab.getByRole('region', { name: 'Chat permissions', exact: true }).getByRole('status').waitFor({ state: 'hidden' });
});

test('failed reads are described as reads, in words', { timeout: 120_000 }, async t => {
  const { page, call, url, profile } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const app = await call('apps.create', { name: 'Read wording', platform: 'react' });
  const tab = await page('/workspace?app=' + app.slug);
  await tab.route('**/api/terminals', route => route.fulfill({ status: 502, contentType: 'text/html', body: '<html>Bad gateway</html>' }));
  await tab.getByRole('button', { name: 'Open terminal', exact: true }).click();
  await tab.getByRole('alert').filter({ hasText: 'The terminal request failed.' }).waitFor({ timeout: 8000 });

  const db = new DatabaseSync(join(profile, 'execution-settings.sqlite'));
  db.exec('DROP TABLE setting_values_global; DROP TABLE setting_values_user; DROP TABLE setting_values_workspace;');
  db.close();
  const response = await tab.evaluate(async address => {
    const answer = await fetch(address);
    return [answer.status, await answer.json()];
  }, url + '/api/ai-providers/settings');
  const [status, body] = response;
  assert.equal(status, 500);
  assert.match(body.errorId, /^ERR(-[0-9A-F]{4}){4}$/);
  assert.deepEqual(body, { error: `Could not load execution settings. Storage failure. Wait a moment and try again. (error ${body.errorId})`, errorId: body.errorId });
});
