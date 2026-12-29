import assert from 'node:assert/strict';
import { followAppLink } from './fixtures/app-link.mjs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { openDownloads } from './browser-tab.mjs';

// The sidebar has two tabs: Jenzi (the workshop) and the selected app (that app's own sections).
const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const visible = { state: 'visible', timeout: 12_000 };

async function sidebarPage(t, route) {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true });
  const apps = {
    react: await fixture.call('apps.create', { name: 'Chore Board', platform: 'react' }),
    linked: await fixture.call('apps.create', { name: 'Garden Log', platform: 'linked' }),
  };
  const tab = await fixture.page(route(apps));
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  const tabs = nav.getByRole('tablist', { name: 'Sidebar sections' });
  const panel = nav.getByRole('tabpanel');
  const switcher = nav.getByRole('combobox', { name: 'Switch app' });
  return { ...fixture, apps, tab, nav, tabs, panel, switcher };
}

const linkNames = async panel => (await panel.getByRole('link').allInnerTexts()).map(text => text.trim()).filter(Boolean);
// Chromium can include the CSS pill in the accessible name. Assert the badge separately.
const sectionRow = (panel, label) => panel.getByRole('link', { name: new RegExp(`^${label}(?: Soon)?$`) });
const selectedTab = async tabs => (await tabs.getByRole('tab', { selected: true }).innerText()).trim();
test('app links use unique readable slugs and old ID links still open the same app', { timeout: 120_000 }, async t => {
  const fx = await actionFixture(t, { scratchRoot, sandbox: true });
  const apps = await Promise.all([1, 2].map(() => fx.call('apps.create', { name: 'Pass Around', platform: 'react' })));
  assert.deepEqual(apps.map(app => app.slug).sort(), ['pass-around', 'pass-around-2']);
  const first = apps.find(app => app.slug === 'pass-around');
  const renamed = await fx.call('apps.rename', { id: first.id, name: 'Round Two' });
  assert.equal(renamed.slug, first.slug);
  await fx.restartShell();
  const tab = await fx.page('/apps');
  const card = tab.getByRole('link', { name: 'Round Two', exact: true });
  assert.equal(await card.getAttribute('href'), '/workspace?app=pass-around');
  await card.click();
  await tab.waitForURL('**/workspace?app=pass-around');
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  await nav.getByRole('tab', { name: 'Round Two', exact: true }).waitFor(visible);
  await nav.getByRole('link', { name: 'Secrets', exact: true }).click();
  await tab.waitForURL('**/secrets?app=pass-around');
  await tab.getByRole('heading', { name: 'Secrets', exact: true }).waitFor(visible);
  await tab.waitForFunction(() => document.querySelector('#jenzi-secret-scope')?.value === 'global');
  const old = await fx.page('/workspace?app=' + first.id);
  await old.getByRole('tab', { name: 'Round Two', exact: true }).waitFor(visible);
  await fx.call('apps.delete', { id: first.id });
  const third = await fx.call('apps.create', { name: 'Pass Around', platform: 'react' });
  assert.equal(third.slug, 'pass-around-3', 'A bookmark must not be reassigned when its app is in Trash');
});

test('sidebar tabs identify their panel when switching by keyboard', { timeout: 120_000 }, async t => {
  const { tab, tabs, panel } = await sidebarPage(t, apps => '/workspace?app=' + apps.react.slug);
  const active = tabs.getByRole('tab', { selected: true });
  const panelId = await panel.getAttribute('id');
  assert.ok(panelId);
  assert.equal(await active.getAttribute('aria-controls'), panelId);
  assert.equal(await panel.getAttribute('aria-labelledby'), await active.getAttribute('id'));
  const startingTab = await active.getAttribute('id');

  await active.focus();
  await tab.keyboard.press('ArrowLeft');
  assert.notEqual(await active.getAttribute('id'), startingTab);
  assert.equal(await active.getAttribute('aria-controls'), panelId);
  assert.equal(await panel.getAttribute('aria-labelledby'), await active.getAttribute('id'));
  assert.equal(await active.evaluate(button => document.activeElement === button), true);
});

test('two-tab sidebar: Agent chat stays off the sidebar but opens from Dashboard, the top bar and a bookmark', { timeout: 120_000 }, async t => {
  const { tab, nav, tabs, url, page } = await sidebarPage(t, () => '/');
  const main = tab.locator('main');
  await tabs.getByRole('tab', { name: 'Jenzi', exact: true, selected: true }).waitFor(visible);
  assert.equal(await nav.getByText('Agent chat', { exact: true }).count(), 0, 'Agent chat must not have a sidebar row');

  const toggle = tab.getByRole('group', { name: 'App controls' }).getByRole('button', { name: 'Toggle assistant', exact: true });
  const composer = tab.getByRole('complementary', { name: 'Assistant' }).locator('textarea.jini-composer-input');
  await composer.waitFor({ ...visible, state: 'hidden' });
  await main.getByRole('button', { name: /^Agent chat\b/ }).click();
  await composer.waitFor(visible);
  assert.equal(tab.url(), url + '/');
  await toggle.click();
  await composer.waitFor({ ...visible, state: 'hidden' });
  await toggle.click();
  await composer.waitFor(visible);
  assert.equal(tab.url(), url + '/');

  const bookmark = await page('/agent-chat');
  await bookmark.getByRole('complementary', { name: 'Assistant' }).locator('textarea.jini-composer-input').waitFor(visible);
  await bookmark.waitForURL(url + '/');
  await bookmark.getByRole('complementary', { name: 'Assistant' }).locator('textarea.jini-composer-input').waitFor(visible);
  await tab.screenshot({ path: join(scratchRoot, 'agent-chat-after.png') });
});

test('two-tab sidebar: Jenzi holds the workshop, the app tab holds the selected app, with a switcher', { timeout: 120_000 }, async t => {
  const { apps, tab, nav, tabs, panel, switcher, url, call } = await sidebarPage(t, () => '/');
  await tabs.waitFor(visible);
  assert.deepEqual(await tabs.getByRole('tab').allInnerTexts(), ['Jenzi', 'App'], 'With no app selected the second tab is a generic App tab');
  assert.equal(await selectedTab(tabs), 'Jenzi');
  assert.deepEqual(await linkNames(panel), ['Dashboard', 'Apps', 'Chat', 'Plugins', 'Agent plugins', 'Skills', 'Connectors', 'Integrations', 'Settings', 'Appearance', 'Secrets', 'Observability', 'Trash'],
    'The Jenzi tab lists only workshop links; Design and Workspace belong to an app');
  await nav.locator('.jini-admin-sidebar-links').waitFor(visible);

  // No app: the app tab offers just the switcher. The old "Pick an app to see its Build, Design
  // and Preview." hint was removed on the owner's call.
  await tabs.getByRole('tab', { name: 'App', exact: true }).click();
  await switcher.waitFor(visible);
  assert.equal(await panel.getByText(/to see its Build, Design and Preview/).count(), 0, 'The pick-an-app hint is gone');
  assert.equal(await panel.getByText('Pick an app', { exact: true }).count(), 0, 'The pick-an-app hint is gone');
  await tab.waitForURL(url + '/apps');
  assert.equal(await selectedTab(tabs), 'App', 'With no app the App tab opens the Apps list and stays selected');
  await nav.locator('.jini-admin-sidebar-links').waitFor(visible);
  const options = await switcher.locator('option').allInnerTexts();
  assert.ok(options.includes('All apps') && options.includes('Chore Board') && options.includes('Garden Log'),
    `The switcher lists every app and All apps (${options})`);

  // Choosing an app opens its workspace, and the app tab follows the app.
  await switcher.selectOption({ label: 'Chore Board' });
  await tab.waitForURL(url + '/workspace?app=' + apps.react.slug);
  await tabs.getByRole('tab', { name: 'Chore Board', exact: true, selected: true }).waitFor(visible);
  await panel.locator('.jenzi-app-nav-name', { hasText: 'Chore Board' }).waitFor(visible);
  assert.deepEqual(await linkNames(panel), ['Build', 'Design canvas', 'Secrets', 'Media', 'People', 'Content', 'Database', 'App settings'],
    'A React app has Build, Design canvas and Secrets, then its App admin rows');
  assert.equal(await panel.getByRole('link', { name: 'Build', exact: true }).getAttribute('aria-current'), 'page');
  assert.equal(await panel.getByRole('link', { name: 'Ship', exact: true }).count(), 0);
  await openDownloads(tab);
  await tab.getByRole('button', { name: 'Download web ZIP', exact: true }).waitFor(visible);
  await tab.keyboard.press('Escape');
  assert.equal(await selectedTab(tabs), 'Chore Board');
  await panel.getByRole('link', { name: 'Build', exact: true }).click();
  assert.equal(await panel.getByRole('link', { name: 'Preview', exact: true }).count(), 0);
  // Picking a workbench tab keeps the app route. A bookmarked tab is a separate landing choice.
  await tab.getByRole('tab', { name: 'Preview', exact: true }).click();
  await tab.getByRole('tab', { name: 'Preview', exact: true, selected: true }).waitFor(visible);
  await tab.getByRole('tabpanel', { name: 'Preview' }).waitFor(visible);
  assert.equal(tab.url(), url + '/workspace?app=' + apps.react.slug);
  assert.equal(await panel.getByRole('link', { name: 'Build', exact: true }).getAttribute('aria-current'), 'page');
  const previewBookmark = url + '/workspace?app=' + apps.react.id + '&tab=preview';
  await tab.goto(previewBookmark);
  await tab.getByRole('tab', { name: 'Preview', exact: true, selected: true }).waitFor(visible);
  await tab.getByRole('tabpanel', { name: 'Preview' }).waitFor(visible);
  assert.equal(tab.url(), previewBookmark);
  assert.equal(await panel.getByRole('link', { name: 'Build', exact: true }).getAttribute('aria-current'), 'page');

  // The app's Secrets are scoped to that app.
  await call('secrets.save', { name: 'JENZI_WIDE_TOKEN', value: 'one' });
  await call('secrets.save', { name: 'CHORE_TOKEN', appId: apps.react.id, value: 'two' });
  await call('secrets.save', { name: 'GARDEN_TOKEN', appId: apps.linked.id, value: 'three' });
  await panel.getByRole('link', { name: 'Secrets', exact: true }).click();
  await tab.waitForURL(url + '/secrets?app=' + apps.react.slug);
  await tabs.getByRole('tab', { name: 'Chore Board', exact: true, selected: true }).waitFor(visible);
  const main = tab.locator('main');
  await main.getByRole('rowheader', { name: 'CHORE_TOKEN', exact: true }).waitFor(visible);
  assert.equal(await main.getByRole('rowheader', { name: 'GARDEN_TOKEN', exact: true }).count(), 0, 'Another app’s secret leaked into this app’s Secrets');
  assert.equal(await main.getByRole('combobox', { name: 'Scope' }).inputValue(), 'global', 'New secrets default to all apps');

  // Switching apps keeps the section, and a linked app gains its phone preview.
  await switcher.selectOption({ label: 'Garden Log' });
  await tab.waitForURL(url + '/secrets?app=' + apps.linked.slug);
  await main.getByRole('rowheader', { name: 'GARDEN_TOKEN', exact: true }).waitFor(visible);
  await panel.getByRole('link', { name: 'Build', exact: true }).click();
  await tab.waitForURL(url + '/workspace?app=' + apps.linked.slug);
  assert.deepEqual(await linkNames(panel), ['Build', 'Design canvas', 'Expo', 'Secrets', 'Media', 'People', 'Content', 'Database', 'App settings']);
  // Owner 12-10: the app's "Expo" row opens the Expo page for this app, and the app tab stays selected.
  await panel.getByRole('link', { name: 'Expo', exact: true }).click();
  await tab.waitForURL(url + '/expo?app=' + apps.linked.slug);
  await tabs.getByRole('tab', { name: 'Garden Log', exact: true, selected: true }).waitFor(visible);
  assert.equal(await panel.locator('[aria-current="page"]').innerText().then(text => text.trim()), 'Expo');
  await panel.getByRole('link', { name: 'Build', exact: true }).click();
  await tab.waitForURL(url + '/workspace?app=' + apps.linked.slug);

  // The Jenzi tab is one click away, and the app tab keeps the last app while in the workshop.
  await tabs.getByRole('tab', { name: 'Jenzi', exact: true }).click();
  assert.equal(tab.url(), url + '/workspace?app=' + apps.linked.slug, 'Switching sidebar tabs must not navigate');
  await panel.getByRole('link', { name: 'Settings', exact: true }).click();
  await tab.waitForURL(url + '/settings');
  assert.equal(await selectedTab(tabs), 'Jenzi');
  await nav.locator('.jini-admin-sidebar-links').waitFor(visible);
  // Jenzi-wide Secrets list every scope.
  await panel.getByRole('link', { name: 'Secrets', exact: true }).click();
  await tab.waitForURL(url + '/secrets');
  await main.getByRole('rowheader', { name: 'JENZI_WIDE_TOKEN', exact: true }).waitFor(visible);
  assert.equal(await main.getByRole('combobox', { name: 'Scope' }).inputValue(), '');
  await tabs.getByRole('tab', { name: 'Garden Log', exact: true }).click();
  await panel.getByRole('link', { name: 'Expo', exact: true }).waitFor(visible);
  await nav.locator('.jini-admin-sidebar-links').waitFor(visible);

  // All apps is the exit to the app cards.
  await switcher.selectOption({ label: 'All apps' });
  await tab.waitForURL(url + '/apps');
  await tab.locator('main').getByRole('link', { name: 'Chore Board', exact: true }).waitFor(visible);
  assert.equal(await selectedTab(tabs), 'Jenzi');
});

// Spec web-mobile-both slice 1: each app shows its kind beside its name, and only apps with a
// phone face (Mobile or Both) get the Expo row. Vue used to get it by mistake (platform !== 'react').
test('two-tab sidebar: the kind label sits beside the app name and the Expo row shows only for Mobile and Both', { timeout: 120_000 }, async t => {
  const { apps, tab, tabs, panel, switcher, url, call } = await sidebarPage(t, apps => '/workspace?app=' + apps.react.id);
  const vue = await call('apps.create', { name: 'Recipe Cards', platform: 'vue' });
  const expo = await call('apps.create', { name: 'Dock Check', platform: 'expo' });
  const cases = [[apps.react, 'Web', false], [vue, 'Web', false], [expo, 'Mobile', true], [apps.linked, 'Web and mobile', true]];
  for (const [app, kind, expoRow] of cases) {
    await tab.goto(url + '/workspace?app=' + app.id);
    await tabs.getByRole('tab', { name: app.name, exact: true, selected: true }).waitFor(visible);
    const head = panel.locator('.jenzi-app-nav-head');
    await head.locator('.jenzi-app-nav-name', { hasText: app.name }).waitFor(visible);
    await head.locator('.jenzi-app-nav-kind').waitFor(visible);
    assert.equal((await head.locator('.jenzi-app-nav-kind').innerText()).trim(), kind, `${app.name} is labelled ${kind}`);
    // Codex verify (slice 1): at the default sidebar width the badges squeezed "Dock Check" and "Garden Log"
    // into an ellipsis. A short name must show whole; the badges move instead.
    await tab.evaluate(() => document.fonts.ready);
    const fit = await head.locator('.jenzi-app-nav-name').evaluate(select => {
      const style = getComputedStyle(select);
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = style.font;
      const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return { text: ctx.measureText(select.selectedOptions[0].text).width, room };
    });
    assert.ok(fit.text <= fit.room, `${app.name} is cut off beside its badges (${Math.ceil(fit.text)}px text, ${Math.floor(fit.room)}px room)`);
    await panel.getByRole('link', { name: 'Build', exact: true }).waitFor(visible);
    assert.equal(await panel.getByRole('link', { name: 'Expo', exact: true }).count(), Number(expoRow),
      `${app.name} (${kind}) ${expoRow ? 'shows' : 'hides'} the Expo row`);
  }
  // Switching from a Mobile app's Expo page to a Web app lands on Preview, never a missing Expo page.
  await tab.goto(url + '/expo?app=' + expo.id);
  await panel.getByRole('link', { name: 'Expo', exact: true }).waitFor(visible);
  await switcher.selectOption({ label: 'Chore Board' });
  await tab.waitForURL(target => target.searchParams.get('app') === apps.react.slug && target.pathname === '/workspace');
});

test('two-tab sidebar: the App admin rows retain their section across React and linked apps', { timeout: 120_000 }, async t => {
  const { apps, tab, tabs, panel, switcher, url } = await sidebarPage(t, apps => '/workspace?app=' + apps.react.id);
  await tabs.getByRole('tab', { name: 'Chore Board', exact: true, selected: true }).waitFor(visible);
  await panel.getByText('App admin', { exact: true }).waitFor(visible);
  const main = tab.locator('main');
  const sections = [
    ['People', 'people'], ['Content', 'content'], ['Database', 'database'], ['App settings', 'settings'],
  ];
  for (const [label, id] of sections) {
    const row = sectionRow(panel, label);
    // Chore Board is a React web app, so its local Admin works and no row says Soon.
    assert.equal(await row.getAttribute('data-soon'), null);
    assert.equal(await panel.getByRole('link', { name: label, exact: true }).count(), 1,
      `The ${label} link keeps its plain accessible name`);
    await row.click();
    await tab.waitForURL(url + '/app-admin?app=' + apps.react.slug + '&section=' + id);
    await main.getByRole('heading', { name: label, exact: true }).waitFor(visible);
    await main.getByText('Local data off', { exact: true }).waitFor(visible);
    assert.equal(await main.getByRole('button', { name: 'Enable local data', exact: true }).count(), Number(id === 'database'));
    assert.equal(await main.getByRole('button', { name: 'Chore Board', exact: true }).count(), Number(id === 'settings'));
    // People and Content are empty while local data is off, so they say where to turn it on.
    assert.equal(await main.getByRole('link', { name: 'Turn on local data under Database', exact: true }).count(),
      Number(id === 'people' || id === 'content'));
    assert.equal(await row.getAttribute('aria-current'), 'page');
    assert.equal(await selectedTab(tabs), 'Chore Board', 'App admin pages keep the app tab');
  }
  await switcher.selectOption({ label: 'Garden Log' });
  await tab.waitForURL(url + '/app-admin?app=' + apps.linked.slug + '&section=settings');
  await tabs.getByRole('tab', { name: 'Garden Log', exact: true, selected: true }).waitFor(visible);
  await main.getByRole('heading', { name: 'App settings', exact: true }).waitFor(visible);
  await main.getByRole('region', { name: 'Agent plugins', exact: true }).waitFor(visible);
  assert.equal(await sectionRow(panel, 'App settings').getAttribute('aria-current'), 'page');
  // A linked app has no local Admin yet, so its People row still says Soon without renaming the link.
  assert.equal(await sectionRow(panel, 'People').getAttribute('data-soon'), 'Soon');
  assert.equal(await panel.getByRole('link', { name: 'People', exact: true }).count(), 1,
    'The Soon badge must leave the People link’s accessible name unchanged');
});

test('two-tab sidebar: the Jenzi tab opens the live Add-ons pages and none shows Soon', { timeout: 120_000 }, async t => {
  const { tab, tabs, panel, url } = await sidebarPage(t, () => '/');
  await tabs.waitFor(visible);
  await panel.getByText('Add-ons', { exact: true }).waitFor(visible);
  const main = tab.locator('main');
  const pages = [
    ['Plugins', '/plugins', () => main.getByRole('tablist', { name: 'Plugin sections' })],
    ['Agent plugins', '/agent-plugins', () => main.getByRole('listitem', { name: 'How Jenzi works', exact: true })],
    ['Skills', '/addons/skills', () => main.getByRole('complementary', { name: 'Skills sections', exact: true })
      .getByRole('button', { name: 'Add a skill', exact: true })],
    ['Connectors', '/addons/connectors', () => main.getByRole('button', { name: 'Add server', exact: true })],
    ['Integrations', '/addons/integrations', () => main.getByRole('link', { name: 'Manage MCP connectors' })],
  ];
  for (const [label, path, control] of pages) {
    const row = sectionRow(panel, label);
    assert.equal(await row.getAttribute('data-soon'), null, label + ' works, so it has no Soon tag');
    await row.click();
    await tab.waitForURL(url + path);
    await main.getByRole('heading', { name: label, exact: true }).waitFor(visible);
    await control().waitFor(visible);
    if (path === '/plugins' || path === '/agent-plugins') {
      assert.equal(await main.getByRole('tab', { name: /Marketplace/ }).count(), 0);
    }
    assert.equal(await main.getByText('Being built', { exact: true }).count(), 0);
    assert.equal(await row.getAttribute('aria-current'), 'page');
    assert.equal(await selectedTab(tabs), 'Jenzi', 'Add-ons pages keep the Jenzi tab');
  }
  const guide = await readFile(new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/SKILL.md', import.meta.url), 'utf8');
  assert.match(guide, /Plugins, Agent plugins, Skills, Connectors and Integrations/);
});

test('two-tab sidebar: an unknown or trashed app ID shows an unavailable state and never falls back to the last app', { timeout: 120_000 }, async t => {
  const { apps, tab, tabs, panel, url, call, page } = await sidebarPage(t, apps => '/workspace?app=' + apps.react.id);
  await tab.getByRole('heading', { name: 'Chore Board', exact: true }).waitFor(visible);
  const missing = '00000000-0000-4000-8000-000000000000';
  const main = tab.locator('main');
  for (const route of ['/workspace?app=' + missing, '/design?app=' + missing, '/secrets?app=' + missing, '/app-admin?app=' + missing + '&section=people']) {
    // A reload keeps this tab's last app in session storage, so a fallback would show it.
    await tab.goto(url + route, { waitUntil: 'commit' });
    await main.getByText('This app isn’t available', { exact: true }).waitFor(visible);
    assert.equal(await main.getByRole('heading', { name: 'Chore Board', exact: true }).count(), 0, `${route} fell back to the last app`);
    assert.equal(await main.getByRole('link', { name: 'All apps', exact: true }).getAttribute('href'), '/apps');
    assert.equal(await selectedTab(tabs), 'Unavailable app');
    await panel.getByText('This app isn’t available', { exact: true }).waitFor(visible);
    assert.equal(await panel.getByRole('link', { name: 'Build', exact: true }).count(), 0, 'An unavailable app must not offer its sections');
  }
  // A trashed app is unavailable too.
  await call('apps.delete', { id: apps.linked.id });
  const trashed = await page('/workspace?app=' + apps.linked.id);
  const trashedMain = trashed.locator('main');
  await trashedMain.getByText('This app isn’t available', { exact: true }).waitFor(visible);
  await trashedMain.getByRole('link', { name: 'All apps', exact: true }).click();
  await trashed.waitForURL(url + '/apps');
});

test('two-tab sidebar: switching apps from the switcher keeps each app’s drafts', { timeout: 120_000 }, async t => {
  const { apps, tab, switcher, url } = await sidebarPage(t, apps => '/workspace?app=' + apps.react.id);
  await tab.getByRole('heading', { name: 'Chore Board', exact: true }).waitFor(visible);
  await tab.getByRole('button', { name: 'Toggle assistant' }).click();
  const field = tab.getByRole('complementary', { name: 'Assistant' }).locator('textarea.jini-composer-input');
  await tab.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await tab.evaluate(() => navigator.clipboard.writeText('Chore Board draft'));
  // A click waits for the chat to finish opening; focus and keys would pass a disabled field by.
  await field.click();
  await field.press('Control+V');
  await tab.waitForFunction(() => document.querySelector('.jini-composer-input')?.value === 'Chore Board draft');
  await switcher.selectOption({ label: 'Garden Log' });
  await tab.waitForURL(url + '/workspace?app=' + apps.linked.slug);
  // The open dock titles itself with the app name too: wait for the page's own heading.
  await tab.getByRole('heading', { level: 1, name: 'Garden Log', exact: true }).waitFor(visible);
  assert.equal(await field.inputValue(), '', 'One app’s draft appeared in another app');
  await field.click();
  const cdp = await tab.context().newCDPSession(tab);
  try {
    const box = await field.boundingBox();
    const drop = { x: box.x + 12, y: box.y + 12,
      data: { items: [{ mimeType: 'text/plain', data: 'Garden Log draft' }], dragOperationsMask: 1 } };
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, ...drop });
  } finally {
    await cdp.detach();
  }
  await tab.waitForFunction(() => document.querySelector('.jini-composer-input')?.value === 'Garden Log draft');
  await switcher.selectOption({ label: 'Chore Board' });
  await tab.waitForURL(url + '/workspace?app=' + apps.react.slug);
  await tab.getByRole('heading', { level: 1, name: 'Chore Board', exact: true }).waitFor(visible);
  assert.equal(await field.inputValue(), 'Chore Board draft');
  await switcher.selectOption({ label: 'Garden Log' });
  await tab.waitForURL(url + '/workspace?app=' + apps.linked.slug);
  await tab.getByRole('heading', { level: 1, name: 'Garden Log', exact: true }).waitFor(visible);
  assert.equal(await field.inputValue(), 'Garden Log draft');
});

test('two-tab sidebar: the owner follows apps.open links and shell.open_page still switches the Jenzi tab', { timeout: 120_000 }, async t => {
  const { apps, tab, tabs, panel, url, send } = await sidebarPage(t, () => '/settings');
  await tabs.waitFor(visible);
  const step = async (toolId, input, destination) => {
    const original = tab.url();
    const { results, events } = await send(tab, [{ toolId, input }]);
    const output = toolOutput(results[0], toolId);
    if (toolId === 'apps.open') await followAppLink(tab, events, original, destination);
    else await tab.waitForURL(url + destination);
    return output;
  };
  const opened = await step('apps.open', { appId: apps.linked.id, tab: 'Secrets' }, '/secrets?app=' + apps.linked.id);
  assert.equal(opened.page, 'secrets');
  await tabs.getByRole('tab', { name: 'Garden Log', exact: true, selected: true }).waitFor(visible);
  const { results } = await send(tab, [{ toolId: 'shell.page_context', input: {}, read: true }]);
  const context = toolOutput(results[0], 'shell.page_context');
  assert.deepEqual([context.page, context.appId], ['secrets', apps.linked.id]);
  await step('apps.open', { appId: apps.react.id, tab: 'Design' }, '/design?app=' + apps.react.id);
  await tabs.getByRole('tab', { name: 'Chore Board', exact: true, selected: true }).waitFor(visible);
  await step('shell.open_page', { page: 'trash' }, '/trash');
  await tabs.getByRole('tab', { name: 'Jenzi', exact: true, selected: true }).waitFor(visible);
  await panel.getByRole('link', { name: 'Trash', exact: true }).waitFor(visible);
  const guide = await readFile(new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/SKILL.md', import.meta.url), 'utf8');
  assert.match(guide, /Jenzi tab/);
  assert.match(guide, /\bSecrets\b[^.]*apps\.open|apps\.open[^.]*\bSecrets\b/);
  const parity = await readFile(new URL('../server/tool-parity.ts', import.meta.url), 'utf8');
  assert.match(parity, /'shell\.sidebar_tab'/);
});

test('two-tab sidebar: the foot is one compact row, Sidebar links on the left and the rail toggle on the right, pinned to the bottom', { timeout: 120_000 }, async t => {
  const { tab, nav } = await sidebarPage(t, () => '/');
  const links = nav.locator('.jini-admin-sidebar-links summary', { hasText: 'Sidebar links' });
  const collapse = nav.getByRole('button', { name: 'Collapse sidebar', exact: true });
  await links.waitFor(visible);
  await collapse.waitFor(visible);
  const geometry = () => tab.evaluate(() => {
    const box = element => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, mid: r.top + r.height / 2, centre: r.left + r.width / 2 }; };
    const sidebar = document.querySelector('.cms-nav');
    const summary = sidebar.querySelector('.jini-admin-sidebar-links summary');
    const toggle = sidebar.querySelector('.cms-rail-toggle');
    const marker = summary && getComputedStyle(summary, '::before').content;
    const trailing = summary && getComputedStyle(summary, '::after').content;
    return { nav: box(sidebar), foot: box(sidebar.querySelector('.cms-foot')), summary: summary && box(summary), toggle: box(toggle), marker, trailing };
  });

  // Closed: one row, the disclosure leading with its triangle, the toggle a small icon button at the end.
  let g = await geometry();
  assert.ok(Math.abs(g.summary.mid - g.toggle.mid) <= 6, `Sidebar links and the rail toggle are not on one row (${JSON.stringify(g)})`);
  assert.ok(g.toggle.left >= g.summary.right - 1, `The rail toggle must sit to the right of Sidebar links (${JSON.stringify(g)})`);
  assert.ok(g.toggle.width <= 40, `The rail toggle is a compact icon button, not a full-width pill (${g.toggle.width}px)`);
  assert.ok(g.marker && g.marker !== 'none', 'The disclosure triangle leads the Sidebar links label');
  assert.ok(!g.trailing || g.trailing === 'none', 'No trailing chevron after the Sidebar links label');
  assert.ok(Math.abs(g.nav.bottom - g.foot.bottom) <= 12, `The footer row is not pinned to the bottom (${JSON.stringify(g)})`);

  // Open: the checkboxes open beneath, the toggle stays on the summary's row.
  await links.click();
  await nav.getByRole('checkbox', { name: 'Trash', exact: true }).waitFor(visible);
  g = await geometry();
  assert.ok(Math.abs(g.summary.mid - g.toggle.mid) <= 6, `Opening Sidebar links moved the rail toggle off its row (${JSON.stringify(g)})`);
  await links.click();

  // Icon rail: only the toggle remains, centred; a click on blank sidebar space expands it again.
  await collapse.click();
  const expand = nav.getByRole('button', { name: 'Expand sidebar', exact: true });
  await expand.waitFor(visible);
  g = await geometry();
  assert.equal(g.summary, null, 'Sidebar links is hidden in the icon rail');
  assert.ok(Math.abs(g.toggle.centre - g.nav.centre) <= 4, `The rail toggle is not centred in the icon rail (${JSON.stringify(g)})`);
  const blank = await tab.evaluate(() => {
    const sidebar = document.querySelector('.cms-nav');
    const rows = [...sidebar.querySelectorAll('.cms-item')].map(row => row.getBoundingClientRect().bottom);
    const box = sidebar.getBoundingClientRect();
    const foot = sidebar.querySelector('.cms-foot').getBoundingClientRect().top;
    return { x: box.left + box.width / 2, y: (Math.max(...rows) + foot) / 2, room: foot - Math.max(...rows) };
  });
  assert.ok(blank.room > 24, `Expected blank sidebar space between the rows and the foot (${JSON.stringify(blank)})`);
  await tab.mouse.click(blank.x, blank.y);
  await collapse.waitFor(visible);
});

test('a pending assistant landing does not move the app the owner switched to', { timeout: 120_000 }, async t => {
  const { apps, tab, tabs, url, send } = await sidebarPage(t, ({ react }) => '/workspace?app=' + react.id + '&tab=code');
  await tabs.getByRole('tab', { name: apps.react.name, exact: true, selected: true }).waitFor(visible);
  const other = '/workspace?app=' + apps.linked.slug + '&tab=code';
  await tab.evaluate(other => {
    const fetcher = window.fetch;
    window.fetch = async (...args) => {
      const response = await fetcher(...args);
      if (typeof args[1]?.body !== 'string' || JSON.parse(args[1].body).tool !== 'agent.reply.follow' ||
          !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) return response;
      const decoder = new TextDecoder();
      let tail = '';
      let switched = false;
      const body = response.body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
          tail += decoder.decode(chunk, { stream: true });
          if (!switched && tail.includes('event: end\n')) {
            // The owner changed apps before the old dock consumes its terminal frame.
            // Defer the route notification to exercise the interval before React unmounts it.
            history.pushState(history.state, '', other);
            switched = true;
          }
          tail = tail.slice(-32);
          controller.enqueue(chunk);
        },
      }));
      return new Response(body, { status: response.status, headers: response.headers });
    };
  }, other);
  const { events, results } = await send(tab, [{ toolId: 'shell.open_page', input: { page: 'trash' } }]);
  assert.equal(toolOutput(results[0], 'shell.open_page').queued, true);
  assert.ok(events.some(event => event.kind === 'window' && event.data.route === '/trash'));
  await tab.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(tab.url(), url + other);
  await tab.evaluate(() => dispatchEvent(new PopStateEvent('popstate')));
  await tabs.getByRole('tab', { name: apps.linked.name, selected: true, exact: true }).waitFor(visible);
});
