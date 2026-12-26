import assert from 'node:assert/strict';
import test from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('admin and app page headings align at a desktop viewport', { timeout: 180_000 }, async t => {
  const { page, call, url } = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const app = await call('apps.create', { name: 'Header fixture', platform: 'linked' });
  const tab = await page('/settings');
  const appQuery = '?app=' + app.slug;
  const routes = [
    '/settings', '/appearance', '/secrets', '/trash', '/plugins', '/agent-plugins',
    '/addons/skills', '/addons/integrations', '/observability',
    '/design' + appQuery, '/expo' + appQuery, '/secrets' + appQuery, '/media' + appQuery,
    ...['people', 'content', 'database', 'settings'].map(section => '/app-admin' + appQuery + '&section=' + section),
  ];
  // Build is left out: its title shares the workbench header row, so the preview keeps the window height.
  const measurements = [];
  for (const path of routes) {
    await tab.goto(url + path, { waitUntil: 'domcontentloaded' });
    if (path.includes(appQuery)) await tab.getByRole('tab', { name: app.name, exact: true, selected: true }).waitFor({ timeout: 15_000 });
    const heading = tab.getByRole('main').getByRole('heading', { level: 1 }).first();
    await heading.waitFor({ timeout: 15_000 }).catch(async error => {
      throw new Error(path + ' ' + (await tab.locator('main').innerText()).slice(0, 350), { cause: error });
    });
    const measurement = { path, ...await heading.evaluate(node => ({
      title: node.textContent, font: getComputedStyle(node).fontSize, x: node.getBoundingClientRect().left,
    })) };
    measurements.push(measurement);
    t.diagnostic(JSON.stringify(measurement));
  }
  const [{ font, x }] = measurements;
  assert.deepEqual(measurements.filter(row => row.font !== font || Math.abs(row.x - x) > 1), [],
    'Page titles should share the Settings heading’s size and left edge');
});
