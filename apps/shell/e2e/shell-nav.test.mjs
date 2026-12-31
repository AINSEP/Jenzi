import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

// These checks wait for the relevant shell controls, not the page's fonts or other assets.
const startNavigation = { waitUntil: 'commit' };

test('the retired Board bookmark opens the same app workspace without a Board sidebar entry', { timeout: 120_000 }, async t => {
  const { page, call, url, send } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, outsideRepoAgent: true, outsideRepoWorkspace: true });
  const app = await call('apps.create', { name: 'Linked bookmark fixture', platform: 'linked' });
  const tab = await page('/board?app=' + app.id + '&task=old-task', startNavigation);
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  await nav.getByRole('link', { name: 'Build', exact: true }).waitFor();
  const workspace = '/workspace?app=' + app.id;
  await tab.waitForURL(url + workspace, { timeout: 5_000 }).catch(() => {});
  assert.deepEqual([tab.url(), await nav.getByRole('link', { name: 'Board', exact: true }).count()], [url + workspace, 0],
    'The old task URL must be replaced with the same app workspace and the Board link removed');
  await tab.getByRole('heading', { name: app.name, exact: true }).waitFor();
  assert.equal(await tab.getByRole('button', { name: 'Go back', exact: true }).isDisabled(), true,
    'Redirecting a bookmark must not add the retired page to history');
  const { results } = await send(tab, [{ toolId: 'shell.page_context', input: {}, read: true }]);
  const context = toolOutput(results[0], 'shell.page_context');
  assert.equal(context.page, 'workspace');
  assert.equal(context.appId, app.id);
  assert.equal(context.taskId, undefined);
  const noTask = await page('/board/?app=' + app.id, startNavigation);
  await noTask.waitForURL(url + workspace);
});

test('keyboard skip-to-content marks the page heading without framing the page column', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  const { page, call } = await actionFixture(t, { scratchRoot, sandbox: true });
  const app = await call('apps.create', { name: 'Page focus fixture', platform: 'linked' });
  const tab = await page('/board?app=' + app.id, startNavigation);
  const main = tab.getByRole('main');
  const heading = main.getByRole('heading', { level: 1 });
  await heading.waitFor();
  const read = node => {
    const style = getComputedStyle(node);
    // Chromium may report the default width even for outline-style: none.
    return { outline: style.outlineStyle === 'none' ? '0px' : style.outlineWidth,
      keyboard: node.matches(':focus-visible'), focused: node === document.activeElement };
  };
  await tab.keyboard.press('Tab');
  assert.equal(await tab.getByRole('link', { name: 'Skip to content' }).evaluate(node => node === document.activeElement), true);
  await tab.keyboard.press('Enter');
  const focused = await main.evaluate(read);
  const stage = process.env.JENZI_UI_POLISH_STATE;
  if (scratchRoot && stage) await tab.screenshot({ path: join(scratchRoot, stage + '-page-outline.png') });
  assert.deepEqual(focused, { outline: '0px', keyboard: true, focused: true },
    'Keyboard Skip to content must move focus without a rust outline around the entire page column');
  // The page can swap its heading while it loads, and a removed element reports empty styles. Read again only then.
  let cue = (await heading.evaluate(read)).outline;
  for (let tries = 0; cue === '' && tries < 20; tries++) cue = (await heading.evaluate(read)).outline;
  assert.equal(cue, '2px', 'Keyboard users still need a visible cue at the heading');
  await tab.keyboard.press('Tab');
  await main.click({ position: { x: 4, y: 4 } });
  assert.equal((await main.evaluate(read)).outline, '0px');
  assert.equal((await heading.evaluate(read)).outline, '0px',
    'Clicking the page column must not show the keyboard cue');
});

test('page history stays in Jenzi and is shared by chrome, shortcuts and agent tools', { timeout: 120_000 }, async t => {
  const { page, send, call, url } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, outsideRepoAgent: true });
  const tab = await page('/');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  const back = tab.getByRole('button', { name: 'Go back', exact: true });
  const forward = tab.getByRole('button', { name: 'Go forward', exact: true });
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  await nav.getByRole('link', { name: 'Dashboard' }).waitFor();
  assert.equal(await back.count(), 1, 'The page column has no Go back button');
  assert.equal(await back.isDisabled(), true);
  assert.equal(await forward.isDisabled(), true);
  await nav.getByRole('tablist', { name: 'Sidebar sections' }).waitFor();
  await nav.getByText('Administration', { exact: true }).waitFor();
  const addOns = nav.getByRole('link').filter({ hasText: /^(Plugins|Agent plugins|Skills|Connectors|Integrations)(Coming soon|Soon)?$/i });
  assert.deepEqual((await addOns.allTextContents()).map(text => text.replace(/(?:Coming )?Soon$/i, '').trim()),
    ['Plugins', 'Agent plugins', 'Skills', 'Connectors', 'Integrations']);
  const assistant = tab.getByRole('button', { name: 'Toggle assistant' });
  await assistant.click();
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  await dock.locator('textarea.jini-composer-input').fill('Keep this draft across history');
  await nav.getByRole('link', { name: 'Apps', exact: true }).click();
  await nav.getByRole('link', { name: 'Appearance', exact: true }).click();
  await back.click();
  await tab.waitForURL(url + '/apps');
  await tab.keyboard.press('Control+]');
  await tab.waitForURL(url + '/appearance');
  await tab.keyboard.press('Meta+[');
  await tab.waitForURL(url + '/apps');
  assert.equal(await dock.locator('textarea.jini-composer-input').inputValue(), 'Keep this draft across history');
  await tab.getByRole('group', { name: 'App controls' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await tab.waitForURL(url + '/settings');
  assert.equal(await forward.isDisabled(), true);
  const step = async (toolId, input, dest) => {
    const { results } = await send(tab, [{ toolId, input }]);
    toolOutput(results[0], toolId);
    await tab.waitForURL(url + dest);
  };
  await step('shell.back', {}, '/apps');
  await step('shell.forward', {}, '/settings');
  proveTool(t, 'shell.back', 'lobby');
  proveTool(t, 'shell.forward', 'lobby');
  await step('shell.open_page', { page: 'secrets' }, '/secrets');
  await step('shell.open_page', { page: 'trash' }, '/trash');
  await step('shell.open_page', { page: 'plugins' }, '/plugins');
  await step('shell.open_page', { page: 'agent-plugins' }, '/agent-plugins');
  await step('shell.open_page', { page: 'integrations' }, '/addons/integrations');
  for (const [page, tabId, name] of [['plugins', 'add', 'Add a plugin'], ['agent-plugins', 'downloaded', 'Downloaded'],
    ['appearance', 'files', 'Theme files'], ['settings', 'about', 'About']]) {
    await step('shell.open_page', { page, tab: tabId }, `/${page}?tab=${tabId}`);
    await tab.getByRole('tab', { name, exact: true, selected: true }).waitFor();
  }
  await step('shell.open_page', { page: 'skills', tab: 'add' }, '/addons/skills?tab=add');
  await tab.getByRole('heading', { name: 'Add a skill', exact: true }).waitFor();
  const wrongTab = await send(tab, [{ toolId: 'shell.open_page', input: { page: 'plugins', tab: 'files' } }]);
  assert.match(JSON.stringify(wrongTab.results[0]), /plugins page has these tabs: installed, downloaded, add/);
  await step('shell.open_page', { page: 'settings' }, '/settings');
  const { results } = await send(tab, [{ toolId: 'shell.page_context', input: {}, read: true }]);
  assert.equal(toolOutput(results[0], 'shell.page_context').page, 'settings');
  const app = await call('apps.create', { name: 'Navigation fixture', platform: 'react' });
  await nav.getByRole('link', { name: 'Apps', exact: true }).click();
  await tab.getByRole('link', { name: app.name, exact: true }).click();
  await tab.waitForURL(url + '/workspace?app=' + app.slug);
  await dock.locator('textarea.jini-composer-input').fill('Keep this workspace draft');
  await tab.getByRole('group', { name: 'App controls' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await tab.waitForURL(url + '/settings');
  assert.equal(await dock.locator('textarea.jini-composer-input').inputValue(), 'Keep this workspace draft',
    'Opening Settings from a workspace must retain the open project chat');
  await back.click();
  await tab.waitForURL(url + '/workspace?app=' + app.slug);
  assert.equal(await dock.locator('textarea.jini-composer-input').inputValue(), 'Keep this workspace draft');
  await assistant.click();
  // On an app page the sidebar shows the app tab; Dashboard is in the Jenzi tab.
  await nav.getByRole('tab', { name: 'Jenzi', exact: true }).click();
  await nav.getByRole('link', { name: 'Dashboard' }).click();
  await tab.waitForURL(url + '/');
  if (process.env.JENZI_TEST_SCRATCH_ROOT) await tab.screenshot({ path: join(process.env.JENZI_TEST_SCRATCH_ROOT, 'shell-nav.png') });
});

test('workspace drafts stay with their project across Apps and Jenzi Back', { timeout: 120_000 }, async t => {
  const { page, call, url } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const first = await call('apps.create', { name: 'Draft workspace fixture', platform: 'react' });
  const second = await call('apps.create', { name: 'Other draft fixture', platform: 'react' });
  const tab = await page('/apps');
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  // From a workspace, Apps is one tab over: Jenzi | <app>.
  const apps = { click: async () => {
    await nav.getByRole('tab', { name: 'Jenzi', exact: true }).click();
    await nav.getByRole('link', { name: 'Apps', exact: true }).click();
  } };
  const back = tab.getByRole('button', { name: 'Go back', exact: true });
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  const field = dock.locator('textarea.jini-composer-input');
  const open = async app => {
    await tab.getByRole('link', { name: app.name, exact: true }).click();
    await tab.waitForURL(url + '/workspace?app=' + app.slug);
  };
  await open(first);
  await tab.getByRole('button', { name: 'Toggle assistant' }).click();
  const marker = 'This unsent workspace draft belongs to the project';
  await field.fill(marker);
  const original = await field.elementHandle();
  await apps.click();
  await tab.waitForURL(url + '/apps');
  assert.equal(await field.inputValue(), '', 'Apps should show its distinct global composer');
  assert.equal(await original.evaluate(element => element.isConnected), false);
  await back.click();
  await tab.waitForURL(url + '/workspace?app=' + first.slug);
  assert.equal(await field.inputValue(), marker, 'Jenzi Back should restore the unsent workspace draft');

  await apps.click();
  await field.fill('Separate global draft');
  await open(second);
  assert.equal(await field.inputValue(), '', 'A second project must not see the first project’s draft');
  await field.fill('Separate second project draft');
  await apps.click();
  assert.equal(await field.inputValue(), 'Separate global draft');
  await open(first);
  assert.equal(await field.inputValue(), marker);
  await apps.click();
  await open(second);
  assert.equal(await field.inputValue(), 'Separate second project draft');
});

test('the page bar right-aligns the app controls on the history row, sits tight over the heading, and the sparkle opens the assistant', { timeout: 120_000 }, async t => {
  const { page } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const tab = await page('/', startNavigation);
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  await nav.getByRole('link', { name: 'Dashboard' }).waitFor();
  const heading = tab.locator('main h1').first();
  await heading.waitFor();
  const box = locator => locator.evaluate(el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; });
  const [bar, history, controls, title] = await Promise.all([box(tab.locator('.jenzi-page-bar')),
    box(tab.getByRole('group', { name: 'Page history' })), box(tab.getByRole('group', { name: 'App controls' })), box(heading)]);
  // The owner wants the icons at the right end of the bar, not centred.
  assert.ok(bar.right - controls.right <= 2, `App controls are not right-aligned in the page bar (${JSON.stringify({ bar, controls })})`);
  assert.ok(Math.abs((controls.top + controls.bottom) / 2 - (history.top + history.bottom) / 2) <= 2, 'App controls left the history row');
  assert.ok(controls.left > history.right, 'App controls overlap the history arrows');
  const topbar = await box(tab.locator('.jini-admin-topbar'));
  assert.ok(topbar.bottom - topbar.top <= 34, `The page bar is ${topbar.bottom - topbar.top}px tall`);
  assert.ok(title.top - topbar.bottom <= 24, `The page heading sits ${title.top - topbar.bottom}px under the page bar`);

  // The top bar and Dashboard share the assistant sparkle icon.
  const toggle = tab.getByRole('group', { name: 'App controls' }).getByRole('button', { name: 'Toggle assistant' });
  assert.equal(await toggle.locator('i.ri-sparkling-2-line').count(), 1, 'The assistant toggle is not the sparkle');
  assert.equal(await toggle.locator('i.ri-chat-3-line').count(), 0);
  const chatAction = tab.locator('main').getByRole('button', { name: /^Agent chat\b/ });
  assert.equal(await chatAction.locator('i.ri-sparkling-2-line').count(), 1);
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await toggle.click();
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  await dock.locator('textarea.jini-composer-input').waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await toggle.click();
  await dock.waitFor({ state: 'hidden' });
  if (process.env.JENZI_TEST_SCRATCH_ROOT) await tab.screenshot({ path: join(process.env.JENZI_TEST_SCRATCH_ROOT, 'page-bar.png') });
});

test('the Glass top bar’s name field never runs under the arrows or the buttons', { timeout: 120_000 }, async t => {
  const { page, call } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  await call('appearance.set', { theme: 'glass', mode: 'light' });
  const tab = await page('/', startNavigation);
  const pill = tab.locator('.jini-admin-topbar-title');
  await pill.waitFor();
  const edges = locator => locator.evaluate(el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right }; });
  async function clear(state) {
    const [name, history, controls] = await Promise.all([edges(pill),
      edges(tab.getByRole('group', { name: 'Page history' })), edges(tab.getByRole('group', { name: 'App controls' }))]);
    assert.ok(name.left >= history.right - 1 && name.right <= controls.left + 1, `${state}: the name field runs under the bar's buttons (${JSON.stringify({ history, name, controls })})`);
  }
  for (const open of [false, true]) {
    await tab.setViewportSize({ width: 1440, height: 800 });
    if (open) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    for (const width of [1440, 901]) {
      await tab.setViewportSize({ width, height: 800 });
      await clear(`${width}px, assistant ${open ? 'open' : 'closed'}`);
    }
  }
});

test('Skills Add-ons links and bookmarks preserve the active project dock', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  const { page, call, url } = await actionFixture(t, { scratchRoot, sandbox: true });
  const app = await call('apps.create', { name: 'Skills navigation fixture', platform: 'linked' });
  const workspace = '/workspace?app=' + app.id;
  const tab = await page(workspace, startNavigation);
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  await nav.getByRole('tab', { name: 'Jenzi', exact: true }).click();
  await nav.getByRole('link', { name: 'Plugins', exact: true }).waitFor();
  const addOns = nav.getByRole('link').filter({ hasText: /^(Plugins|Agent plugins|Skills|Connectors|Integrations)(Coming soon|Soon)?$/i });
  assert.deepEqual((await addOns.allTextContents()).map(text => text.replace(/(?:Coming )?Soon$/i, '').trim()),
    ['Plugins', 'Agent plugins', 'Skills', 'Connectors', 'Integrations'], 'Connectors belongs between Skills and Integrations');
  await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  const composer = tab.getByRole('complementary', { name: 'Assistant' }).locator('textarea.jini-composer-input');
  await composer.fill('Keep this project draft on Add-ons');
  await nav.getByRole('link', { name: 'Skills', exact: true }).click();
  await tab.waitForURL(url + '/addons/skills');
  await tab.getByRole('heading', { level: 1, name: 'Skills', exact: true }).waitFor();
  assert.equal(await composer.inputValue(), 'Keep this project draft on Add-ons');
  await tab.getByRole('button', { name: 'Go back', exact: true }).click();
  await tab.waitForURL(url + workspace);
  assert.equal(await composer.inputValue(), 'Keep this project draft on Add-ons');

  const direct = await page('/addons/skills', startNavigation);
  await direct.getByRole('heading', { name: 'Skills', exact: true }).waitFor();
  const legacy = await page('/integrations', startNavigation);
  await legacy.waitForURL(url + '/addons/connectors?tab=external-mcp');
  await legacy.getByRole('heading', { name: 'Connectors', exact: true }).waitFor();
  assert.equal(await legacy.getByRole('button', { name: 'Go back', exact: true }).isDisabled(), true);
});
