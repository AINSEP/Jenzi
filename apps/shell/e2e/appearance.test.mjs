import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { defaultAdminTheme } from '@jini-ai/ui/theme';
import { chromium } from 'playwright';
import { actionFixture, toolOutput, unseal } from './action-fixture.mjs';
import { sandboxShell } from './sandbox-shell.mjs';
import { pageTool } from './shell-tools.mjs';
import { startShell } from '../server/start.mjs';
import { themeConfig } from '@jenzi/appearance/contract';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const waitFor = (tab, predicate, arg) => tab.waitForFunction(predicate, arg, { timeout: 8000 });
const computed = node => node.evaluate(el => {
  const { backgroundColor, color, fontFamily, borderTopLeftRadius } = getComputedStyle(el);
  return { backgroundColor, color, fontFamily, borderTopLeftRadius };
});
const choice = (tab, group, name) => tab.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true });
const checked = async (tab, group) => tab.getByRole('radiogroup', { name: group }).getByRole('radio', { checked: true }).getAttribute('aria-label');
const openTab = (tab, name) => tab.getByRole('tab', { name, exact: true }).click();

// Save secret is the primary action only once a value is typed; nothing here submits it.
async function enableSecretButton(tab) {
  const form = tab.getByRole('form', { name: 'Custom secret', exact: true });
  const button = form.getByRole('button', { name: 'Save secret', exact: true });
  await form.getByLabel('Scope', { exact: true }).selectOption({ label: 'Jenzi (all projects)' });
  await form.getByLabel('Secret value', { exact: true }).fill('dummy-value');
  assert.ok(await button.isEnabled());
  await button.evaluate(async el => {
    const transitions = el.getAnimations().filter(animation => animation instanceof CSSTransition);
    await Promise.allSettled(transitions.map(animation => animation.finished));
  });
}

test('Plain shell paints Glide in Inter Tight served by Jenzi, never by Google Fonts', { timeout: 65_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  await mkdir(scratchRoot, { recursive: true });
  const scratch = await mkdtemp(join(scratchRoot, 'offline-font-'));
  const isolated = await sandboxShell(scratch);
  const repoRoot = join(scratch, 'fixture-repo');
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); } finally {
      try { await shell?.close(); } finally {
        isolated.restore();
        await unseal(scratch);
        await rm(scratch, { recursive: true, force: true });
      }
    }
  });
  await mkdir(repoRoot);
  shell = await startShell({ repoRoot, defaultDataDir: join(scratch, 'profile') });
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const tab = await browser.newPage();
  await bindShellSession(tab.context(), shell);
  // Every frame's requests, including ones the runtime defers until after window load.
  const requests = [];
  tab.on('request', request => requests.push(request.url()));
  await tab.route('**/*', route => new URL(route.request().url()).origin === shell.url ? route.fallback() : route.abort('internetdisconnected'));
  await tab.goto(shell.url, { waitUntil: 'load', timeout: 35_000 });
  await tab.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor({ timeout: 8_000 });
  await tab.evaluate(() => document.fonts.ready);
  const font = await tab.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font-ui'));
  assert.match(font, /^\s*["']Inter Tight["'], .*system-ui/, 'Glide names Inter Tight first, with its fallback stack');
  const heading = await tab.getByRole('heading', { name: 'Dashboard', exact: true }).evaluate(el => getComputedStyle(el).fontFamily);
  assert.match(heading, /^"?Inter Tight"?,/, 'The Dashboard heading is not set in Inter Tight');
  const loaded = await tab.evaluate(() => [...document.fonts]
    .filter(face => face.family.replace(/["']/g, '') === 'Inter Tight' && face.status === 'loaded').length);
  assert.ok(loaded > 0, 'No Inter Tight face finished loading');
  const served = requests.filter(url => url.startsWith(shell.url + '/') && /\/inter-tight-latin-wght-normal\.woff2$/.test(new URL(url).pathname));
  assert.ok(served.length > 0, 'Inter Tight did not come from the Jenzi shell: ' + JSON.stringify(requests.filter(url => /\.woff2/.test(url))));
  await tab.getByRole('link', { name: 'Apps', exact: true }).click({ timeout: 4_000 });
  await tab.waitForURL(shell.url + '/apps', { timeout: 4_000 });
  await tab.getByRole('button', { name: 'New app', exact: true }).click({ timeout: 4_000 });
  await tab.getByRole('form', { name: 'New app', exact: true }).waitFor({ timeout: 4_000 });
  const google = requests.filter(url => ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(new URL(url).hostname));
  assert.deepEqual(google, [], 'The shell asked Google Fonts for a font');
});

test('Appearance switches theme, mode and font on Jini components and shell pages, live and persisted per install', { timeout: 150_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  const { page, call, send, restartShell } = await actionFixture(t, { scratchRoot });
  const { id } = await call('apps.create', { name: 'Appearance fixture', platform: 'react' });
  const tab = await page('/design?app=' + id);
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  await tab.emulateMedia({ colorScheme: 'light' });
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  const toolbar = tab.getByRole('group', { name: 'Design actions' });
  await toolbar.waitFor();
  await tab.evaluate(() => { window.__sameDocument = true; });
  // The sidebar has a Jenzi tab (workshop pages) and an app tab (Build, Design, Preview, Secrets).
  const jenziTab = nav.getByRole('tab', { name: 'Jenzi', exact: true });
  const appTab = nav.getByRole('tab', { name: 'Appearance fixture', exact: true });
  await jenziTab.click();
  const entry = nav.getByRole('link', { name: 'Appearance', exact: true });
  assert.equal(await entry.count(), 1, 'The look cannot be changed: Administration has no Appearance page');
  await entry.click();
  const sections = tab.getByRole('tablist', { name: 'Appearance sections' });
  assert.equal(await sections.getByRole('tab', { selected: true }).textContent(), 'UI', 'Appearance does not open on the UI tab');
  await openTab(tab, 'Themes');
  assert.equal(await checked(tab, 'Themes'), 'Glide', 'Glide is the default theme');
  await openTab(tab, 'UI');
  await choice(tab, 'Color mode', 'Light').check();
  await tab.getByRole('button', { name: 'Toggle assistant' }).click();
  const surfaces = {
    sidebar: () => tab.locator('.cms-nav'),
    button: () => tab.getByRole('button', { name: 'Save secret' }),
    secretsCard: () => tab.getByRole('form', { name: 'Custom secret', exact: true }),
    chatDock: () => tab.locator('.admin-chat-dock .jini-chat-pane'),
    designToolbar: () => toolbar,
  };
  // Navigate inside the app (no reload) so every reading proves the change applied live.
  async function snapshot() {
    await nav.getByRole('link', { name: 'Secrets', exact: true }).click();
    await surfaces.button().waitFor();
    await enableSecretButton(tab);
    const values = {};
    for (const key of ['sidebar', 'button', 'secretsCard', 'chatDock']) values[key] = await computed(surfaces[key]());
    await appTab.click();
    await nav.getByRole('link', { name: 'Design canvas', exact: true }).click();
    await toolbar.waitFor();
    values.designToolbar = await computed(toolbar);
    await jenziTab.click();
    await entry.click();
    await tab.getByRole('radiogroup', { name: 'Color mode' }).waitFor();
    return values;
  }
  const light = await snapshot();
  assert.equal(light.button.backgroundColor, 'rgb(0, 0, 0)', 'Glide light keeps primary buttons black');
  await choice(tab, 'Color mode', 'Dark').check();
  await waitFor(tab, () => document.documentElement.dataset.colorScheme === 'dark');
  const dark = await snapshot();
  for (const key of Object.keys(light)) assert.notEqual(dark[key].backgroundColor, light[key].backgroundColor, key + ' did not react to the color mode');
  await openTab(tab, 'Themes');
  await choice(tab, 'Themes', 'Mono').check();
  const mono = await snapshot();
  for (const key of Object.keys(dark)) assert.notDeepEqual(mono[key], dark[key], key + ' did not react to the theme');
  await choice(tab, 'Font', 'Manrope').check();
  const manrope = await snapshot();
  for (const key of Object.keys(manrope)) assert.match(manrope[key].fontFamily, /Manrope/, key + ' did not react to the font');
  await choice(tab, 'Color mode', 'System').check();
  await tab.emulateMedia({ colorScheme: 'dark' });
  await waitFor(tab, () => document.documentElement.dataset.colorScheme === 'dark');
  await tab.emulateMedia({ colorScheme: 'light' });
  await waitFor(tab, () => document.documentElement.dataset.colorScheme === 'light');
  assert.equal(await tab.evaluate(() => window.__sameDocument), true, 'Appearance changes reloaded the page');

  const { results } = await send(tab, [
    { toolId: 'appearance.set', input: { theme: 'classic', mode: 'dark', font: 'geist', accent: '#99bb55' } },
    { toolId: 'appearance.get', input: {}, read: true },
    { toolId: 'shell.open_page', input: { page: 'appearance' } },
  ]);
  assert.equal(toolOutput(results[0], 'appearance.set').theme, 'classic');
  const state = toolOutput(results[1], 'appearance.get');
  assert.deepEqual({ theme: state.theme, mode: state.mode, font: state.font, accent: state.accent },
    { theme: 'classic', mode: 'dark', font: 'geist', accent: '#99bb55' });
  assert.ok(state.themes.some(theme => theme.id === 'glide'), 'appearance.get lists the available themes');
  await waitFor(tab, () => location.pathname === '/appearance' && document.documentElement.dataset.jenziTheme === 'classic');
  await openTab(tab, 'Themes');
  assert.equal(await checked(tab, 'Themes'), 'Classic', 'The agent change did not reach the open window');
  await restartShell();
  const fresh = await page('/appearance');
  await fresh.getByRole('radiogroup', { name: 'Color mode' }).waitFor();
  await waitFor(fresh, () => document.documentElement.dataset.colorScheme === 'dark');
  assert.equal(await checked(fresh, 'Color mode'), 'Dark');
  assert.equal(await checked(fresh, 'Font'), 'Geist');
  assert.equal(await fresh.getByLabel('Accent color').inputValue(), '#99bb55');
  await openTab(fresh, 'Themes');
  assert.equal(await checked(fresh, 'Themes'), 'Classic');
  proveTool(t, 'appearance.set', 'lobby');
  proveTool(t, 'appearance.get', 'lobby');
  assert.match(await fresh.locator('body').evaluate(el => getComputedStyle(el).fontFamily), /Geist/);
});

test('Appearance imports only token-only theme.css, applies it, and exports, duplicates and removes themes', { timeout: 150_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  const { page, restartShell } = await actionFixture(t, { scratchRoot });
  const tab = await page('/appearance');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  await tab.emulateMedia({ colorScheme: 'light' });
  await tab.getByRole('link', { name: 'Settings', exact: true }).waitFor();
  const css = tab.getByLabel('Theme file contents');
  assert.equal(await css.count(), 1, 'The Appearance page has no theme.css import');
  const submit = tab.getByRole('button', { name: 'Import theme.css', exact: true });
  const themes = tab.getByRole('radiogroup', { name: 'Themes', includeHidden: true }).getByRole('radio', { includeHidden: true });
  await choice(tab, 'Color mode', 'Light').check();
  const builtIn = await themes.count();
  await openTab(tab, 'Theme files');
  for (const input of ['body{display:none}', ':root{display:none}', ':root{--surface:url(https://invalid.example/image)}',
    '@import "https://invalid.example/theme.css";', ':root{--bg:red}</style><script>alert(1)</script>']) {
    await css.fill(input);
    await submit.click();
    await tab.getByRole('alert').filter({ hasText: /custom propert|token/i }).waitFor();
    assert.equal(await tab.locator('body').evaluate(el => getComputedStyle(el).display), 'block');
    assert.equal(await themes.count(), builtIn, 'A rejected theme was added: ' + input);
  }
  await tab.getByLabel('Theme name').fill('Mint test');
  await css.fill(':root { --surface: #afefd7; }\n:root[data-color-scheme="dark"] { --surface: #102e2a; }');
  await submit.click();
  await openTab(tab, 'Themes');
  await choice(tab, 'Themes', 'Mint test').waitFor();
  assert.equal(await checked(tab, 'Themes'), 'Mint test');
  const card = tab.locator('.appearance-panel').first();
  await waitFor(tab, () => getComputedStyle(document.querySelector('.appearance-panel')).backgroundColor === 'rgb(175, 239, 215)');
  assert.equal(await card.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(175, 239, 215)');
  await openTab(tab, 'Theme files');
  const exportEvent = tab.waitForEvent('download');
  await tab.getByRole('button', { name: 'Export theme.css' }).click();
  const download = await exportEvent;
  assert.equal(download.suggestedFilename(), 'theme.css');
  let exported = '';
  for await (const chunk of await download.createReadStream()) exported += chunk;
  assert.match(exported, /--surface: #afefd7/);
  await restartShell();
  const fresh = await page('/appearance');
  await fresh.emulateMedia({ colorScheme: 'light' });
  await openTab(fresh, 'Themes');
  await choice(fresh, 'Themes', 'Mint test').waitFor();
  assert.equal(await checked(fresh, 'Themes'), 'Mint test');
  await fresh.getByRole('button', { name: 'Remove Mint test' }).click();
  await choice(fresh, 'Themes', 'Mint test').waitFor({ state: 'detached' });
  assert.equal(await checked(fresh, 'Themes'), 'Glide');
  await openTab(fresh, 'Theme files');
  await fresh.getByRole('button', { name: 'Duplicate', exact: true }).click();
  assert.match(await fresh.getByLabel('Theme file contents').inputValue(), /--font-ui/);
  assert.equal(await fresh.getByLabel('Theme name').inputValue(), 'Glide copy');
  await fresh.getByRole('button', { name: 'Import theme.css', exact: true }).click();
  await openTab(fresh, 'Themes');
  await choice(fresh, 'Themes', 'Glide copy').waitFor();
  await fresh.getByLabel('Upload theme.css').setInputFiles({ name: 'other.css', mimeType: 'text/css', buffer: Buffer.from(':root { --surface: #789abc; }') });
  // The file is read asynchronously, so wait for it to land in the field.
  await waitFor(fresh, () => [...document.querySelectorAll('textarea')].some(field => field.value.includes('#789abc')));

  // A theme that leaves tokens out falls back to Jini's default theme underneath, never to blank.
  const holes = await fresh.evaluate(() => {
    const sheets = ['jenzi-theme-base', 'jenzi-theme-custom'].map(id => document.getElementById(id));
    const saved = sheets.map(sheet => sheet.textContent);
    sheets[0].textContent = ':root { --primary: #123456; }';
    sheets[1].textContent = '';
    const root = getComputedStyle(document.documentElement);
    const read = name => root.getPropertyValue(name).trim();
    const panel = getComputedStyle(document.querySelector('.appearance-panel'));
    const result = { primary: read('--primary'), surface: read('--surface'), space: read('--space-4'),
      jiniPanel: read('--jini-theme-panel-bg'), panelBg: panel.backgroundColor, padding: panel.paddingTop };
    sheets.forEach((sheet, index) => { sheet.textContent = saved[index]; });
    return result;
  });
  assert.equal(holes.primary, '#123456', 'A token the theme sets still wins over the Jini fallback');
  assert.equal(holes.surface, defaultAdminTheme.light.surface, 'A token the theme leaves out falls back to Jini');
  assert.equal(holes.jiniPanel, defaultAdminTheme.light.surface, 'Jini components get Jini\'s default for a missing token');
  assert.equal(holes.panelBg, 'rgb(245, 245, 245)', 'Shell cards stay painted when the theme leaves --surface out');
  assert.notEqual(holes.space, '', 'Spacing falls back to Jini\'s scale');
  assert.notEqual(holes.padding, '0px', 'Shell layout keeps its spacing when the theme leaves it out');
});

test('A theme.css layer keeps its base theme’s picture and layout, and removing it returns to that base', { timeout: 60_000 }, async t => {
  const { page, call } = await actionFixture(t, { scratchRoot });
  await call('appearance.set', { theme: 'glass' });
  await call('appearance.import', { name: 'Glass layer', css: ':root { --primary: #123456; }' });
  const tab = await page('/appearance');
  await openTab(tab, 'Themes');
  await choice(tab, 'Themes', 'Glass layer').waitFor();
  assert.equal(await checked(tab, 'Themes'), 'Glass layer');
  const frame = () => tab.evaluate(() => {
    const { dataset } = document.documentElement;
    return { picture: 'backdrop' in dataset, nav: dataset.nav, topbar: dataset.topbar };
  });
  assert.deepEqual(await frame(), { picture: true, nav: 'pill', topbar: 'separate' });
  await tab.getByRole('button', { name: 'Remove Glass layer' }).click();
  await choice(tab, 'Themes', 'Glass layer').waitFor({ state: 'detached' });
  assert.equal(await checked(tab, 'Themes'), 'Glass');
});

test('An exported Glass theme keeps its pictures, pill menu and separate top bar when it is added again', { timeout: 60_000 }, async t => {
  const { page, call } = await actionFixture(t, { scratchRoot });
  await call('appearance.set', { theme: 'glass' });
  const exported = await call('appearance.export', {});
  assert.deepEqual(exported.manifest.layout, { navigation: 'pill', topbar: 'separate' });
  assert.deepEqual(Object.keys(exported.images).sort(), Object.values(exported.manifest.backdrop).sort());
  await call('appearance.import', { package: { ...exported, manifest: { ...exported.manifest, name: 'Glass copy' } } });
  const tab = await page('/appearance');
  await waitFor(tab, () => 'backdrop' in document.documentElement.dataset);
  const frame = await tab.evaluate(() => {
    const { dataset } = document.documentElement;
    return { nav: dataset.nav, topbar: dataset.topbar, picture: getComputedStyle(document.documentElement).getPropertyValue('--canvas-image').trim().slice(0, 21) };
  });
  assert.deepEqual(frame, { nav: 'pill', topbar: 'separate', picture: 'url("data:image/webp;' });
  assert.deepEqual(Object.values((await call('appearance.export', {})).images).sort(), Object.values(exported.images).sort());
});

test('The default theme is the one line in the theme config', { timeout: 60_000 }, async t => {
  const { call } = await actionFixture(t, { scratchRoot });
  const look = await call('appearance.get', {});
  assert.equal(look.theme, themeConfig.defaultTheme);
});

test('Appearance audit rejects unsupported CSS values and syntax at the server boundary', { timeout: 60_000 }, async t => {
  const { request, call } = await actionFixture(t, { scratchRoot });
  const cases = [
    ['arbitrary font import', '@import "https://invalid.example/theme.css"; :root { --surface: red; }'],
    ['nested rule', ':root { @media (color) { --surface: red; } }'],
    ['trailing rule', ':root { --surface: red; } body { color: red; }'],
    ['ordinary URL', ':root { --surface: url(theme.png); }'],
    ['alternative image source', ':root { --surface: src("theme.png"); }'],
    ['priority over owner settings', ':root { --font-ui: serif !important; }'],
    ['reserved bridge input', ':root[data-color-scheme="dark"] { --jini-theme-panel-bg: red; }'],
    ['unterminated string', ":root { --font-ui: 'Plain serif; }"],
    ['unterminated comment', ':root { --surface: red; /* comment }'],
    ['oversize', ':root { --font-ui: ' + 'é'.repeat(16_384) + '; }'],
  ];
  const accepted = [];
  for (const [name, css] of cases) {
    const response = await request('appearance.import', { name, css });
    if (response.status !== 400) accepted.push([name, response.status]);
    await response.text();
  }
  assert.deepEqual(accepted, [], 'Import must reject out-of-contract CSS: ' + JSON.stringify(accepted));
  assert.equal((await call('appearance.get', {})).imported.length, 0);
  const withComments = await call('appearance.import', { name: 'Commented',
    css: '/* theme notes */ :root { --surface: /* note */ color-mix(in srgb, white 80%, black); }' });
  assert.equal(withComments.imported.length, 1, 'Ordinary comments and safe color syntax must still work');
});

test('Appearance audit rejects malformed UTF-8 in the HTTP theme import', { timeout: 60_000 }, async t => {
  const { sessionHeaders, url, call } = await actionFixture(t, { scratchRoot });
  const body = Buffer.concat([
    Buffer.from("{\"tool\":\"appearance.import\",\"input\":{\"name\":\"Broken bytes\",\"css\":\":root { --font-ui: '"),
    Buffer.from([0xff]), Buffer.from("'; }\"}}"),
  ]);
  const response = await fetch(url + '/api/tools/call', { method: 'POST',
    headers: { ...sessionHeaders(), origin: url, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body });
  assert.equal(response.status, 400, 'The server silently replaced malformed UTF-8 in the theme JSON');
  assert.equal((await call('appearance.get', {})).imported.length, 0);
});

test('Appearance audit rejects a non-UTF-8 theme upload before populating the editor', { timeout: 60_000 }, async t => {
  const { page } = await actionFixture(t, { scratchRoot });
  const tab = await page('/appearance?tab=files');
  const editor = tab.getByLabel('Theme file contents');
  await editor.fill(':root { --font-ui: serif; }');
  await tab.getByLabel('Upload theme.css').setInputFiles({ name: 'broken.css', mimeType: 'text/css',
    buffer: Buffer.concat([Buffer.from(':root { --font-ui: "'), Buffer.from([0xff]), Buffer.from('"; }')]) });
  const result = await Promise.race([
    tab.getByRole('alert').filter({ hasText: /UTF-8/i }).waitFor().then(() => 'rejected'),
    waitFor(tab, () => document.querySelector('.appearance-css')?.value?.includes('\uFFFD')
      || document.querySelector('textarea')?.value.includes('\uFFFD')).then(() => 'replacement character accepted'),
  ]);
  assert.equal(result, 'rejected');
  assert.equal(await editor.inputValue(), ':root { --font-ui: serif; }');
});

test('Appearance audit migrates the old local dark-mode choice once and persists it', { timeout: 85_000 }, async t => {
  const { page, call, restartShell, url } = await actionFixture(t, { scratchRoot });
  const cached = (target, mode) => waitFor(target, expected =>
    localStorage.getItem('jenzi-shell-color-scheme') === null &&
    JSON.parse(localStorage.getItem('jenzi-appearance'))?.mode === expected, mode);
  const isMigration = request => request.url() === url + '/api/tools/call' && request.method() === 'POST'
    && request.postDataJSON()?.tool === 'appearance.migrate_mode';
  async function confirmMigration(target, expected) {
    const response = await target.waitForResponse(r => isMigration(r.request()), { timeout: 8000 });
    assert.equal(response.request().postDataJSON().input.mode, 'dark');
    assert.equal(response.status(), 200);
    assert.equal((await response.json()).mode, expected);
    await cached(target, expected);
  }
  const tab = await page('/appearance');
  await tab.emulateMedia({ colorScheme: 'light' });
  // Finish the initial read before replacing its cache with a legacy-only profile.
  await cached(tab, 'system');
  await tab.evaluate(() => {
    localStorage.removeItem('jenzi-appearance');
    localStorage.setItem('jenzi-shell-color-scheme', 'dark');
  });
  // The first render must use the legacy preference before the server can supply Dark.
  const gate = Promise.withResolvers();
  await tab.route('**/api/tools/call', async route => {
    if (isMigration(route.request())) await gate.promise;
    await route.fallback();
  });
  async function checkFirstPaint() {
    try {
      await tab.reload();
      await tab.getByRole('radiogroup', { name: 'Color mode' }).waitFor();
      assert.equal(await checked(tab, 'Color mode'), 'Dark', 'Legacy Dark preference reset to System');
      await waitFor(tab, () => document.documentElement.dataset.colorScheme === 'dark');
    } finally { gate.resolve(); }
  }
  await Promise.all([confirmMigration(tab, 'dark'), checkFirstPaint()]);
  assert.equal((await pageTool(tab, 'appearance.get', {})).mode, 'dark');
  await tab.context().close();
  await restartShell();
  assert.equal((await call('appearance.get', {})).mode, 'dark');
  // A stale legacy key in a second profile cannot overwrite a newer explicit System choice.
  const fresh = await page('/appearance');
  await cached(fresh, 'dark');
  await call('appearance.set', { mode: 'system' });
  await fresh.evaluate(() => localStorage.setItem('jenzi-shell-color-scheme', 'dark'));
  await Promise.all([confirmMigration(fresh, 'system'), fresh.reload()]);
  await waitFor(fresh, () => document.querySelector('input[name="appearance-mode"][value="system"]')?.checked);
  assert.equal((await call('appearance.get', {})).mode, 'system');
});

test('Appearance audit round-trips an active custom theme independently of the receiving base', { timeout: 95_000 }, async t => {
  const { page, call } = await actionFixture(t, { scratchRoot });
  await call('appearance.set', { theme: 'classic', mode: 'dark', font: 'manrope', accent: '#526a94' });
  await call('appearance.import', { name: 'Original classic', css: ':root { --surface: #9fe2c5; --r-sm: 14px; }\n:root[data-color-scheme="dark"] { --surface: #123f3b; --highlight: #442244; }' });
  const tab = await page('/appearance');
  await openTab(tab, 'Themes');
  await choice(tab, 'Themes', 'Original classic').waitFor();
  const tokens = () => tab.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return ['--surface', '--bg', '--primary', '--r-sm', '--font-ui', '--highlight', '--nav-bg', '--nav-active-bg', '--overlay', '--shadow-md']
      .map(name => style.getPropertyValue(name).trim());
  });
  const expectedDark = await tokens();
  await openTab(tab, 'UI');
  await choice(tab, 'Color mode', 'Light').check();
  await waitFor(tab, () => document.documentElement.dataset.colorScheme === 'light');
  const expectedLight = await tokens();
  await openTab(tab, 'Theme files');
  await tab.getByRole('button', { name: 'Duplicate', exact: true }).click();
  const copy = { name: await tab.getByLabel('Theme name').inputValue(), css: await tab.getByLabel('Theme file contents').inputValue() };
  const exportEvent = tab.waitForEvent('download');
  await tab.getByRole('button', { name: 'Export theme.css' }).click();
  const download = await exportEvent;
  let exported = '';
  for await (const chunk of await download.createReadStream()) exported += chunk;
  await openTab(tab, 'Themes');
  await choice(tab, 'Themes', 'Glide').check();
  await openTab(tab, 'UI');
  await choice(tab, 'Font', 'Theme default').check();
  await tab.getByRole('button', { name: 'Reset to default accent' }).click();
  await openTab(tab, 'Theme files');
  await tab.getByLabel('Theme name').fill('Round trip');
  await tab.getByLabel('Theme file contents').fill(exported);
  await tab.getByRole('button', { name: 'Import theme.css', exact: true }).click();
  await openTab(tab, 'Themes');
  await choice(tab, 'Themes', 'Round trip').waitFor();
  const actualLight = await tokens();
  await openTab(tab, 'UI');
  await choice(tab, 'Color mode', 'Dark').check();
  await waitFor(tab, () => document.documentElement.dataset.colorScheme === 'dark');
  const actualDark = await tokens();
  assert.deepEqual({ light: actualLight, dark: actualDark, copyName: copy.name, matchesExport: copy.css === exported },
    { light: expectedLight, dark: expectedDark, copyName: 'Original classic copy', matchesExport: true },
    'Export and Duplicate must capture the resolved theme, including its originating base and current overrides');
});

test('Appearance audit shares a saved owner or agent change with another open window', { timeout: 90_000 }, async t => {
  const { page, send } = await actionFixture(t, { scratchRoot });
  const writer = await page('/appearance');
  const reader = await writer.context().newPage();
  await reader.goto(new URL('/appearance', writer.url()).href);
  await openTab(reader, 'Themes');
  await openTab(writer, 'Themes');
  await choice(reader, 'Themes', 'Glide').waitFor();
  await choice(writer, 'Themes', 'Glide').waitFor();
  await choice(writer, 'Themes', 'Mono').check();
  await choice(reader, 'Themes', 'Mono').waitFor();
  let actual = await checked(reader, 'Themes');
  try {
    await waitFor(reader, () => document.documentElement.dataset.jenziTheme === 'mono');
    await writer.getByRole('button', { name: 'Toggle assistant' }).click();
    const { results } = await send(writer, [{ toolId: 'appearance.set', input: { theme: 'classic' } }]);
    assert.equal(toolOutput(results[0], 'appearance.set').theme, 'classic');
    await waitFor(reader, () => document.documentElement.dataset.jenziTheme === 'classic');
    actual = await checked(reader, 'Themes');
  } catch (error) {
    assert.fail('The other window stayed on ' + await checked(reader, 'Themes') + ': ' + error.message);
  }
  assert.equal(actual, 'Classic');
});

test('Appearance audit saves an accent even when the owner immediately leaves Appearance', { timeout: 65_000 }, async t => {
  const { page, call } = await actionFixture(t, { scratchRoot });
  const tab = await page('/appearance');
  await tab.getByLabel('Accent color').waitFor();
  await tab.evaluate(() => {
    const input = document.querySelector('input[type=color]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '#526a94');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (document.documentElement.style.getPropertyValue('--highlight') !== '#526a94') throw Error('Picker did not apply the accent');
    document.querySelector('a[href="/settings"]').click();
  });
  await tab.getByRole('tab', { name: 'Language', exact: true }).waitFor();
  for (let attempt = 0; attempt < 20; attempt++) {
    if ((await call('appearance.get', {})).accent === '#526a94') return;
    await new Promise(resolve => setTimeout(resolve, 70));
  }
  assert.equal((await call('appearance.get', {})).accent, '#526a94', 'Leaving the route discarded the pending accent');
});

test('Appearance audit checks sidebar, buttons, pages and real Jini dialogs in all six looks', { timeout: 145_000 }, async t => {
  const { page } = await actionFixture(t, { scratchRoot });
  const tab = await page('/appearance');
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  const open = name => nav.getByRole('link', { name, exact: true }).click();
  await tab.getByRole('button', { name: 'Toggle assistant' }).click();
  const rows = [], mismatches = [];
  const read = async (locator, roles) => locator.evaluate((element, roles) => {
    const actual = getComputedStyle(element);
    const probe = document.createElement('span');
    element.append(probe);
    const expected = Object.fromEntries(Object.entries(roles).map(([property, token]) => {
      probe.style[property] = 'var(' + token + ')';
      return [property, getComputedStyle(probe)[property]];
    }));
    probe.remove();
    return { actual: Object.fromEntries(Object.keys(roles).map(property => [property, actual[property]])), expected };
  }, roles);
  for (const [theme, font, titleFont] of [['Glide', 'Inter Tight', 'Inter Tight'], ['Mono', 'Geist', 'Geist'], ['Classic', 'DM Sans', 'Space Grotesk']]) {
    await openTab(tab, 'Themes');
    await choice(tab, 'Themes', theme).check();
    await openTab(tab, 'UI');
    for (const mode of ['Light', 'Dark']) {
      await choice(tab, 'Color mode', mode).check();
      await waitFor(tab, scheme => document.documentElement.dataset.colorScheme === scheme, mode.toLowerCase());
      const checks = {};
      const record = async (key, locator, roles) => {
        const value = await read(locator, roles);
        for (const property of Object.keys(roles)) if (value.actual[property] !== value.expected[property])
          mismatches.push({ theme, mode, key, property, actual: value.actual[property], expected: value.expected[property] });
        checks[key] = value.actual;
      };
      await record('appearance', tab.locator('.appearance-panel').first(), { backgroundColor: '--surface', fontFamily: '--font-ui' });
      await record('sidebar', tab.locator('.cms-nav'), { backgroundColor: '--nav-bg', fontFamily: '--font-ui' });
      await record('active sidebar link', nav.getByRole('link', { name: 'Appearance', exact: true }), { backgroundColor: '--nav-active-bg', color: '--nav-active-fg' });
      await open('Secrets');
      await enableSecretButton(tab);
      await record('secrets card', tab.getByRole('form', { name: 'Custom secret', exact: true }), { backgroundColor: '--surface' });
      await record('Jini primary button', tab.getByRole('button', { name: 'Save secret' }), { backgroundColor: '--primary', fontFamily: '--font-ui' });
      await record('chat dock', tab.locator('.admin-chat-dock .jini-chat-pane'), { backgroundColor: '--surface', fontFamily: '--font-ui' });
      await dock.getByRole('button', { name: 'Settings', exact: true }).click();
      await tab.getByRole('menuitem', { name: /More settings/ }).click();
      const dialog = tab.getByRole('dialog', { name: 'Chat settings' });
      await record('chat settings dialog', dialog, { backgroundColor: '--surface', color: '--fg', fontFamily: '--font-ui' });
      await record('chat settings open tab', dialog.getByRole('tab', { selected: true }), { borderBottomColor: '--selected-ring' });
      checks.chatHeadingWeight = await dialog.getByRole('heading', { name: 'Chat settings' }).evaluate(el => getComputedStyle(el).fontWeight);
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await open('Settings');
      await tab.getByRole('tab', { name: 'User interface' }).click();
      await record('Jini Settings card', tab.locator('.jini-settings-section-card').first(), { backgroundColor: '--surface', fontFamily: '--font-ui' });
      // Settings is a page with top tabs now, not a tabbed dialog: record the open tab's weight.
      checks.settingsWeight = await tab.getByRole('tablist', { name: 'Settings sections' }).getByRole('tab', { selected: true })
        .evaluate(el => getComputedStyle(el).fontWeight);
      checks.inlineJini = await tab.evaluate(() => Array.from(document.documentElement.style).filter(name => name.startsWith('--jini-')));
      assert.deepEqual(checks.inlineJini, [], 'Jini inline variables must not take precedence over the bridge');
      await open('Dashboard');
      const heading = tab.locator('main h1').first();
      await heading.waitFor();
      const typography = await heading.evaluate(el => {
        const css = getComputedStyle(el);
        return { font: css.fontFamily, weight: css.fontWeight, size: css.fontSize };
      });
      checks.dashboard = typography;
      assert.match(checks.appearance.fontFamily, new RegExp(font));
      assert.match(typography.font, new RegExp(titleFont));
      rows.push({ theme, mode, ...checks });
      await open('Appearance');
    }
  }
  for (const row of rows) t.diagnostic(JSON.stringify(row));
  assert.deepEqual(mismatches, []);

  const middle = async name => {
    const box = await dock.getByRole('button', { name, exact: true }).boundingBox();
    return box.y + box.height / 2;
  };
  assert.ok(Math.abs(await middle('Close assistant') - await middle('Settings')) < 1, 'The close button lines up with the header buttons');
  // Glass blurs its dialogs; an info tip inside one must still open where it was placed.
  await openTab(tab, 'Themes');
  await choice(tab, 'Themes', 'Glass').check();
  await waitFor(tab, () => document.documentElement.hasAttribute('data-backdrop'));
  await dock.getByRole('button', { name: 'Settings', exact: true }).click();
  await tab.getByRole('menuitem', { name: /More settings/ }).click();
  const dialog = tab.getByRole('dialog', { name: 'Chat settings' });
  await dialog.locator('.jini-ui-info-tip-icon').first().hover();
  const drift = await dialog.locator('.jini-ui-info-tip-bubble').evaluate(el => {
    const box = el.getBoundingClientRect();
    return Math.abs(box.left + box.width / 2 - parseFloat(el.style.left));
  });
  assert.ok(drift < 1, `The info tip opened ${drift}px from its place`);
});

test('Appearance audit validates agent inputs and keeps owner-only operations off the roster', { timeout: 90_000 }, async t => {
  const { call, turn } = await actionFixture(t, { scratchRoot });
  const invalid = [
    { theme: 'unknown' }, { mode: 'auto' }, { font: 'serif' }, { accent: '#abc' },
    { mode: 'dark', accent: 'red' }, { accent: 123 }, { mode: 'light', unknown: true },
  ];
  const valid = { theme: 'mono', mode: 'dark', font: 'geist', accent: '#526a94' };
  const { results } = await turn([
    ...invalid.map(input => ({ toolId: 'appearance.set', input })),
    { toolId: 'appearance.get', input: {}, read: true },
    { toolId: 'appearance.set', input: valid },
    { toolId: 'appearance.set', input: { accent: '' } },
    { toolId: 'appearance.import', input: { name: 'Agent import', css: ':root { --bg: #fff; }' } },
    { toolId: 'appearance.remove', input: { id: 'custom-absent' } },
    { toolId: 'appearance.migrate_mode', input: { mode: 'dark' } },
  ]);
  for (let index = 0; index < invalid.length; index++) {
    const result = results[index];
    assert.ok(result.isError, 'Invalid input accepted: ' + JSON.stringify({ input: invalid[index], result }));
  }
  assert.equal(toolOutput(results[invalid.length], 'appearance.get').mode, 'system', 'Invalid args partially changed the saved state');
  const owner = await call('appearance.get', {});
  assert.equal(owner.accent, null);
  assert.equal(owner.theme, toolOutput(results.at(-3), 'appearance.import').theme);
  assert.equal(owner.mode, valid.mode);
  assert.equal(owner.font, valid.font);
  for (const result of results.slice(-2)) {
    assert.ok(result.isError && /HTTP 404: UNKNOWN_TOOL:/.test(JSON.stringify(result)),
      'Owner-only tool reachable through the agent bridge: ' + JSON.stringify(result));
  }
  assert.deepEqual(owner.imported.map(theme => theme.name), ['Agent import']);
});
