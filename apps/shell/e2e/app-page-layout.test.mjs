import assert from 'node:assert/strict';
import test from 'node:test';
import { actionFixture } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';

const timeout = { timeout: 120_000 };

test('app headings share a left edge and keep the full build preview', timeout, async t => {
  const fixture = await actionFixture(t, { sandbox: true });
  const app = await fixture.call('apps.create', { name: 'Layout fixture', platform: 'expo' });
  const web = await fixture.call('apps.create', { name: 'Build fixture', platform: 'react' });
  const tab = await browserTab(fixture, '/apps');
  await tab.setViewportSize({ width: 1280, height: 800 });
  const measurements = [];
  const sidebar = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  for (const route of ['design', 'expo', 'secrets', 'workspace']) {
    const selected = route === 'workspace' ? web : app;
    await tab.goto(fixture.url + '/' + route + '?app=' + selected.slug + (route === 'workspace' ? '&tab=preview' : ''));
    await sidebar.getByRole('combobox', { name: 'Switch app' }).waitFor({ timeout: 12_000 });
    const heading = tab.getByRole('main').getByRole('heading', { level: 1 }).first();
    await heading.waitFor({ timeout: 12_000 });
    const sidebarWidth = (await sidebar.boundingBox()).width;
    // A page can swap its heading just after it first shows. A removed node measures as zero, so read one in the page.
    let measured;
    for (let attempt = 0; !measured && attempt < 40; attempt++) {
      if (attempt) await tab.waitForTimeout(250);
      measured = await heading.evaluate(element => {
        if (!element.isConnected) return null;
        const ancestors = [];
        for (let node = element.parentElement; node; node = node.parentElement) {
          const padding = parseFloat(getComputedStyle(node).paddingLeft);
          if (padding) ancestors.push([node.className, padding]);
          if (node.matches('main')) break;
        }
        return { x: element.getBoundingClientRect().left, ancestors };
      });
    }
    assert.ok(measured, 'The ' + route + ' page heading never stayed on the page');
    measurements.push({ route, sidebarWidth, ...measured });
    t.diagnostic(JSON.stringify(measurements.at(-1)));
  }
  const preview = tab.locator('.preview-pane .preview-render');
  await preview.waitFor();
  const { height } = await preview.boundingBox();
  t.diagnostic('Build preview height at 1280x800: ' + height + 'px');
  assert.ok(height >= 600, 'Build preview height at 1280x800 was ' + height);
  const [{ x, sidebarWidth }] = measurements;
  assert.deepEqual(measurements.filter(row => Math.abs(row.x - x) > 1 || row.sidebarWidth !== sidebarWidth), []);
});

test('Design keeps one app switcher when the mobile navigation drawer opens', timeout, async t => {
  const fixture = await actionFixture(t, { sandbox: true });
  const app = await fixture.call('apps.create', { name: 'Drawer fixture', platform: 'react' });
  const tab = await browserTab(fixture, '/design?app=' + app.slug);
  await tab.setViewportSize({ width: 390, height: 800 });
  const picker = tab.getByRole('main').getByRole('combobox', { name: 'App', exact: true });
  await picker.waitFor();
  await tab.locator('.jini-admin-topbar-toggle').click();
  await tab.getByRole('combobox', { name: 'Switch app', exact: true }).waitFor();
  assert.equal(await picker.isVisible(), false, 'The drawer already exposes the app switcher');
  await tab.locator('.cms-nav-close').click();
  await picker.waitFor();
});
