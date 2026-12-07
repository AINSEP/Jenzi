import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { validateThemeCss } from '../src/shared/appearance.ts';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const waitFor = (tab, predicate, arg) => tab.waitForFunction(predicate, arg, { timeout: 8000 });
const choice = (tab, group, name) => tab.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true });
const checked = async (tab, group) => tab.getByRole('radiogroup', { name: group }).getByRole('radio', { checked: true }).getAttribute('aria-label');
const style = (locator, property) => locator.evaluate((el, name) => getComputedStyle(el)[name], property);
const card = (tab, name) => tab.locator('.appearance-option').filter({ has: tab.getByRole('radio', { name, exact: true }) });
const katex = createRequire(import.meta.url).resolve('katex/dist/fonts/KaTeX_Main-Regular.woff2', { paths: [join(import.meta.dirname, '../../../node_modules/.pnpm/node_modules')] });

const packageCss = `:root {
  --font-ui: 'Package Serif', Georgia, serif;
  --font-display: 'Package Serif', Georgia, serif;
  --bg: #fdf6e3;
  --surface: #fffaf0;
  --fg: #2b2a26;
  --muted: #6b675e;
  --border: #e4dccb;
  --primary: #2b2a26;
  --primary-ink: #fdf6e3;
  --highlight: #2266ff;
  --highlight-ink: #ffffff;
}
:root[data-color-scheme="dark"] {
  --bg: #001b26;
  --surface: #062b36;
  --fg: #eee8d5;
  --muted: #93a1a1;
  --border: #0f3a47;
  --primary: #eee8d5;
  --primary-ink: #001b26;
}
`;
const packageManifest = { name: 'Paper', description: 'Warm paper with a blue accent.',
  fonts: [{ family: 'Package Serif', file: 'fonts/package-serif.woff2', weight: 400, style: 'normal' }] };

async function packageFolder(root, name, { manifest = packageManifest, css = packageCss, font = true } = {}) {
  const folder = join(root, name);
  await mkdir(join(folder, 'fonts'), { recursive: true });
  if (manifest) await writeFile(join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2));
  await writeFile(join(folder, 'theme.css'), css);
  if (font) await writeFile(join(folder, 'fonts', 'package-serif.woff2'), await readFile(katex));
  return folder;
}

async function appearancePage(t, options = {}) {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  const fixture = await actionFixture(t, { scratchRoot });
  const tab = await fixture.page(options.route ?? '/appearance');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  await tab.emulateMedia({ colorScheme: 'light' });
  await tab.getByRole('link', { name: 'Settings', exact: true }).waitFor();
  return { ...fixture, tab };
}

test('Appearance 2: top bar, sidebar and page read as one surface in Glide light and dark', { timeout: 60_000 }, async t => {
  const { tab, call } = await appearancePage(t, { route: '/' });
  for (const mode of ['light', 'dark']) {
    await call('appearance.set', { theme: 'glide', mode });
    await tab.reload();
    await waitFor(tab, scheme => document.documentElement.dataset.colorScheme === scheme, mode);
    const [bar, sidebar, page] = await Promise.all(['.jini-admin-topbar', '.cms-nav', '.jini-admin-content']
      .map(selector => style(tab.locator(selector), 'backgroundColor')));
    const pageCanvas = page === 'rgba(0, 0, 0, 0)' ? await style(tab.locator('.jini-admin-layout'), 'backgroundColor') : page;
    assert.equal(bar, sidebar, `Glide ${mode}: the top bar (${bar}) breaks against the sidebar (${sidebar})`);
    assert.equal(bar, pageCanvas, `Glide ${mode}: the top bar (${bar}) breaks against the page (${pageCanvas})`);
    const edge = await style(tab.locator('.jini-admin-topbar'), 'borderBottomColor');
    assert.equal(edge, await style(tab.locator('.cms-nav'), 'borderRightColor'), `Glide ${mode}: the top bar edge differs from the sidebar edge`);
  }
});

test('Appearance 2: the page heading shows a focus ring only for keyboard focus', { timeout: 60_000 }, async t => {
  const { tab } = await appearancePage(t, { route: '/' });
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  const ring = () => tab.locator('main h1').evaluate(el => getComputedStyle(el).outlineStyle);
  await nav.getByRole('link', { name: 'Secrets', exact: true }).click();
  await tab.locator('main h1').waitFor();
  await tab.mouse.click(900, 700);
  await tab.keyboard.press('ArrowDown');
  assert.equal(await ring(), 'none', 'Scrolling with the keyboard after a click outlines the page heading');
  await tab.keyboard.press('Escape');
  await tab.evaluate(() => document.querySelector('main').focus());
  assert.equal(await ring(), 'none', 'Route focus on the content outlines the page heading');
  await tab.goto(tab.url());
  await tab.locator('main h1').waitFor();
  await tab.keyboard.press('Tab');
  await tab.keyboard.press('Enter');
  await waitFor(tab, () => document.activeElement?.tagName === 'MAIN');
  assert.equal(await ring(), 'solid', 'The skip link no longer marks where keyboard focus landed');
});

test('Appearance 2: shell and page weights follow the theme heading, strong and body weights', { timeout: 60_000 }, async t => {
  const sources = ['src/styles/shell.css', 'src/styles/pages.css', 'src/styles/workspace.css', 'src/features/design/design.css'];
  for (const file of sources) {
    const css = await readFile(new URL('../' + file, import.meta.url), 'utf8');
    const fixed = css.split('\n').map((line, index) => [index + 1, line])
      .filter(([, line]) => /font-weight:\s*\d|font:\s*\d{3}\b/.test(line));
    assert.deepEqual(fixed.map(([number]) => file + ':' + number), [], 'Hardcoded font weights ignore the theme');
  }
  const { tab, call } = await appearancePage(t, { route: '/' });
  await call('appearance.import', { name: 'Light weights', css: ':root { --weight-heading: 300; --weight-body: 300; --weight-strong: 300; }' });
  await tab.reload();
  await waitFor(tab, () => document.documentElement.dataset.jenziTheme?.startsWith('custom-'));
  for (const selector of ['.cms-group', '.cms-item', '.sidebar-brand', '.dashboard-action strong'])
    assert.equal(await style(tab.locator(selector).first(), 'fontWeight'), '300', selector + ' ignores the theme weight');
});

test('Appearance 2: the accent swatch shows the effective accent and resets to the design system accent', { timeout: 60_000 }, async t => {
  const { tab, call } = await appearancePage(t);
  const swatch = tab.getByLabel('Accent colour', { exact: true });
  const reset = tab.getByRole('button', { name: 'Reset to default accent' });
  await choice(tab, 'Color mode', 'Dark').check();
  await call('appearance.import', { name: 'Pink dark', css: ':root[data-color-scheme="dark"] { --highlight: #ff00aa; }' });
  await tab.reload();
  await waitFor(tab, () => document.documentElement.dataset.colorScheme === 'dark');
  await waitFor(tab, () => document.querySelector('input[type="color"]')?.value === '#ff00aa');
  assert.equal(await reset.count(), 0, 'Reset shows while the accent is already the default');
  await swatch.evaluate(el => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '#33aa55'); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await reset.waitFor();
  await waitFor(tab, () => getComputedStyle(document.documentElement).getPropertyValue('--highlight').trim() === '#33aa55');
  await reset.click();
  await reset.waitFor({ state: 'detached' });
  await waitFor(tab, () => document.querySelector('input[type="color"]')?.value === '#ff00aa');
  await waitFor(tab, () => getComputedStyle(document.documentElement).getPropertyValue('--highlight').trim() === '#ff00aa');
  assert.equal((await call('appearance.get', {})).accent, null, 'Reset did not save the design system accent');
});

test('Appearance 2: imported cards preview their own colours, many design systems scroll, and Add opens the package upload', { timeout: 90_000 }, async t => {
  const { tab, call } = await appearancePage(t);
  await tab.setViewportSize({ width: 1100, height: 900 });
  await call('appearance.import', { name: 'Navy', css: ':root { --bg: #123456; --surface: #234567; --highlight: #abcdef; }' });
  for (const name of ['Extra one', 'Extra two', 'Extra three']) await call('appearance.import', { name, css: ':root { --surface: #eeeeee; }' });
  await tab.reload();
  const navyCard = card(tab, 'Navy');
  assert.equal(await style(navyCard.locator('.appearance-preview-half').first(), 'backgroundColor'), 'rgb(18, 52, 86)',
    'An imported card previews its base theme instead of its own colours');
  assert.equal(await style(navyCard.locator('.appearance-preview-rail i').first(), 'backgroundColor'), 'rgb(171, 205, 239)');
  const row = tab.locator('.appearance-themes');
  assert.ok(await row.evaluate(el => el.scrollWidth > el.clientWidth + 10), 'Seven design systems do not form a scrolling row');
  const next = tab.getByRole('button', { name: 'Next design systems' });
  const previous = tab.getByRole('button', { name: 'Previous design systems' });
  assert.equal(await previous.isDisabled(), true, 'Previous is enabled at the start of the row');
  await next.click();
  await waitFor(tab, () => document.querySelector('.appearance-themes').scrollLeft > 50);
  await waitFor(tab, () => !document.querySelector('[aria-label="Previous design systems"]').disabled);
  const add = tab.getByRole('button', { name: 'Add design system' });
  assert.equal(await add.evaluate(el => el.closest('.appearance-themes')?.lastElementChild?.contains(el)), true, 'Add design system is not the last card');
  await add.click();
  await waitFor(tab, () => document.activeElement?.closest('#appearance-add'));
  assert.equal(await tab.getByRole('heading', { name: 'Add a design system' }).isVisible(), true);
});

test('Appearance 2: a design system package uploads as a folder or files, with fonts, and bad packages are refused with a reason', { timeout: 120_000 }, async t => {
  const { tab, call } = await appearancePage(t);
  const root = join(scratchRoot, 'packages-' + Date.now());
  const paper = await packageFolder(root, 'paper');
  await tab.getByLabel('Upload design system folder').setInputFiles(paper);
  await choice(tab, 'Design system', 'Paper').waitFor();
  assert.equal(await checked(tab, 'Design system'), 'Paper');
  await waitFor(tab, () => getComputedStyle(document.documentElement).getPropertyValue('--font-ui').includes('Package Serif'));
  await waitFor(tab, () => document.fonts.load('16px "Package Serif"').then(faces => faces.length > 0));
  assert.match(await card(tab, 'Paper').innerText(), /Warm paper with a blue accent/);
  const stored = (await call('appearance.get', {})).imported.find(theme => theme.name === 'Paper');
  assert.deepEqual(stored.fonts.map(font => font.family), ['Package Serif']);

  const cases = [
    ['no-manifest', { manifest: null }, /manifest\.json/],
    ['no-dark', { css: ':root { --bg: #ffffff; }' }, /dark/i],
    ['bad-css', { css: packageCss + ':root { --bg: url(https://invalid.example/x.png); }' }, /custom propert|token/i],
    ['bad-font', { manifest: { ...packageManifest, name: 'Bad font', fonts: [{ family: 'Bad', file: 'fonts/missing.woff2', weight: 400 }] } }, /missing\.woff2/],
    ['bad-name', { manifest: { ...packageManifest, name: '' } }, /name/i],
  ];
  for (const [name, options, reason] of cases) {
    const folder = await packageFolder(root, name, options);
    const files = ['theme.css', ...(options.manifest === null ? [] : ['manifest.json']), 'fonts/package-serif.woff2'].map(file => join(folder, file));
    await tab.getByLabel('Upload design system files').setInputFiles(files);
    await tab.getByRole('alert').filter({ hasText: reason }).waitFor();
    assert.equal(await checked(tab, 'Design system'), 'Paper', name + ' changed the active design system');
  }
  const again = await packageFolder(root, 'paper-files', { manifest: { ...packageManifest, name: 'Paper files' } });
  await tab.getByLabel('Upload design system files').setInputFiles(['manifest.json', 'theme.css', 'fonts/package-serif.woff2'].map(file => join(again, file)));
  await choice(tab, 'Design system', 'Paper files').waitFor();
});

test('Appearance 2: export writes the same package, the template downloads, and the info dialog lists the real contract', { timeout: 90_000 }, async t => {
  const { tab } = await appearancePage(t);
  await tab.evaluate(() => {
    window.__written = {};
    const dir = path => ({
      kind: 'directory', name: path || 'picked',
      getDirectoryHandle: async (name) => dir((path ? path + '/' : '') + name),
      getFileHandle: async (name) => ({ createWritable: async () => {
        const chunks = [];
        return { write: async data => { chunks.push(data); }, close: async () => {
          window.__written[(path ? path + '/' : '') + name] = await new Blob(chunks).text();
        } };
      } }),
    });
    window.showDirectoryPicker = async () => dir('');
  });
  await tab.getByRole('button', { name: 'Export design system' }).click();
  await waitFor(tab, () => Object.keys(window.__written).some(file => file.endsWith('theme.css')));
  const written = await tab.evaluate(() => window.__written);
  const prefix = Object.keys(written).find(file => file.endsWith('manifest.json')).replace(/manifest\.json$/, '');
  const manifest = JSON.parse(written[prefix + 'manifest.json']);
  assert.equal(manifest.name, 'Glide');
  assert.ok(validateThemeCss(written[prefix + 'theme.css']).ok, 'The exported theme.css fails its own import rules');
  assert.match(written[prefix + 'theme.css'], /:root\[data-color-scheme="dark"\]/);

  await tab.getByRole('button', { name: 'What a design system needs' }).click();
  const dialog = tab.getByRole('dialog', { name: 'What a design system needs' });
  await dialog.waitFor();
  const text = await dialog.innerText();
  for (const file of ['manifest.json', 'theme.css', 'fonts/']) assert.ok(text.includes(file), 'The guide does not explain ' + file);
  const { themeTokens } = await import('../src/themes/contract.ts');
  for (const token of themeTokens.filter(token => token.required)) assert.ok(text.includes(token.name), 'The guide does not list ' + token.name);
  await tab.evaluate(() => { delete window.showDirectoryPicker; });
  const downloads = [];
  tab.on('download', download => downloads.push(download.suggestedFilename()));
  await dialog.getByRole('button', { name: 'Download template' }).click();
  await tab.waitForTimeout(1500);
  assert.deepEqual(downloads.sort(), ['manifest.json', 'theme.css'], 'The template did not download as manifest.json and theme.css');
});

test('Appearance 2: agents can export the active design system, and the guide documents it', { timeout: 90_000 }, async t => {
  const { tab, call, send } = await appearancePage(t);
  const direct = await call('appearance.export', {});
  assert.equal(direct.manifest.name, 'Glide');
  assert.ok(validateThemeCss(direct.css).ok);
  const { results } = await send(tab, [{ toolId: 'appearance.export', input: {}, read: true }]);
  const exported = toolOutput(results[0], 'appearance.export');
  assert.equal(exported.manifest.name, 'Glide');
  const guide = await readFile(new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/SKILL.md', import.meta.url), 'utf8');
  assert.match(guide, /appearance\.export/);
});

test('Appearance 2: sidebar links show and hide sidebar items, persist, and stay at the bottom of the sidebar', { timeout: 60_000 }, async t => {
  const { tab } = await appearancePage(t, { route: '/' });
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  const links = nav.locator('summary', { hasText: 'Sidebar links' });
  await links.click();
  const trash = nav.getByRole('checkbox', { name: 'Trash', exact: true });
  await trash.uncheck();
  await nav.getByRole('link', { name: 'Trash', exact: true }).waitFor({ state: 'detached' });
  await tab.reload();
  await nav.getByRole('link', { name: 'Secrets', exact: true }).waitFor();
  assert.equal(await nav.getByRole('link', { name: 'Trash', exact: true }).count(), 0, 'A hidden sidebar link came back after reload');
  await tab.setViewportSize({ width: 1200, height: 420 });
  const bottoms = await tab.evaluate(() => {
    const navBox = document.querySelector('.cms-nav').getBoundingClientRect();
    const foot = document.querySelector('.jenzi-sidebar-links').closest('.cms-foot, .jenzi-sidebar-foot').getBoundingClientRect();
    return { nav: Math.round(navBox.bottom), foot: Math.round(foot.bottom) };
  });
  assert.ok(Math.abs(bottoms.nav - bottoms.foot) <= 12, `Sidebar links are not pinned to the bottom (${JSON.stringify(bottoms)})`);
  await tab.setViewportSize({ width: 1440, height: 950 });
  await links.click();
  await nav.getByRole('checkbox', { name: 'Trash', exact: true }).check();
  await nav.getByRole('link', { name: 'Trash', exact: true }).waitFor();
});
