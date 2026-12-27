import assert from 'node:assert/strict';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import crypto from 'node:crypto';
import fs, { mkdir, readFile, readdir, rename, symlink, writeFile } from 'node:fs/promises';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { checkThemePackage, validateThemeCss } from '@jenzi/appearance/contract';
import { maxManifestBytes, maxPackageFontBytes } from '@jini-ai/theming';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const waitFor = (tab, predicate, arg) => tab.waitForFunction(predicate, arg, { timeout: 8000 });
const choice = (tab, group, name) => tab.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true });
const checked = async (tab, group) => tab.getByRole('radiogroup', { name: group }).getByRole('radio', { checked: true }).getAttribute('aria-label');
const openTab = (tab, name) => tab.getByRole('tab', { name, exact: true }).click();
const style = (locator, property) => locator.evaluate((el, name) => getComputedStyle(el)[name], property);
const card = (tab, name) => tab.locator('.appearance-option').filter({ has: tab.getByRole('radio', { name, exact: true, includeHidden: true }) });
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

const fixTest = (name, run) => test('Appearance package fixes: ' + name, { timeout: 90_000 }, run);
const fontPath = packageManifest.fonts[0].file;
const fontPackage = (data, name = packageManifest.name) => ({
  manifest: { ...packageManifest, name }, css: packageCss, fonts: { [fontPath]: data.toString('base64') },
});
const themePackage = (name, css = packageCss) => ({ manifest: { name }, css });

async function requestAppearance(request, tool, input = {}) {
  const response = await request('appearance.' + tool, input);
  return { status: response.status, body: await response.json() };
}

async function rejectsAppearance(request, tool, input, reason, label = tool) {
  const result = await requestAppearance(request, tool, input);
  assert.equal(result.status, 400, label + ' should reject with a useful input error');
  assert.match(JSON.stringify(result.body), reason, label);
}

function mockBuiltin(t, module, key, replacement) {
  const mock = t.mock.method(module, key, replacement);
  syncBuiltinESMExports();
  return () => { mock.mock.restore(); syncBuiltinESMExports(); };
}

fixTest('the pre-blurred wallpaper experiment preserves the outside picture and contrast fallback', async t => {
  const previous = process.env.SHELL_PREBLURRED_WALLPAPER;
  process.env.SHELL_PREBLURRED_WALLPAPER = '1';
  t.after(() => {
    // An unset flag selects live blur for the other appearance checks.
    if (previous === undefined) delete process.env.SHELL_PREBLURRED_WALLPAPER;
    else process.env.SHELL_PREBLURRED_WALLPAPER = previous;
  });
  const { call, page } = await actionFixture(t, { scratchRoot });
  await call('appearance.set', { theme: 'glass', mode: 'system' });
  const tab = await page('/');
  await tab.emulateMedia({ colorScheme: 'light' });
  await tab.locator('html[data-preblurred-wallpaper][data-color-scheme="light"]').waitFor({ state: 'attached' });
  const readLayers = () => tab.locator('.jini-admin-main-col').evaluate(panel => {
    const sheet = getComputedStyle(panel, '::before');
    return { sheet: sheet.backgroundImage, filter: sheet.backdropFilter, outside: getComputedStyle(document.body).backgroundImage };
  });

  const light = await readLayers();
  assert.match(light.sheet, /day-soft\.webp/);
  assert.match(light.outside, /day\.webp/);
  assert.equal(light.filter, 'none');
  await tab.emulateMedia({ colorScheme: 'dark' });
  await tab.locator('html[data-color-scheme="dark"]').waitFor({ state: 'attached' });
  const dark = await readLayers();
  assert.match(dark.sheet, /night-soft\.webp/);
  assert.match(dark.outside, /night\.webp/);
  assert.equal(dark.filter, 'none');
  await tab.emulateMedia({ contrast: 'more' });
  assert.deepEqual(await readLayers(), { sheet: 'none', filter: 'none', outside: 'none' });
});

fixTest('all built-ins import their own export', async t => {
  const { call } = await actionFixture(t, { scratchRoot });
  const { effectiveTokens } = await import('@jenzi/appearance/contract');
  const glide = await readFile(new URL('../../../features/appearance/src/themes/glide/theme.css', import.meta.url), 'utf8');
  const builtIns = (await call('appearance.get', {})).themes.filter(theme => theme.builtIn);
  assert.ok(builtIns.length, 'The app advertised built-in themes');
  for (const { id: theme } of builtIns) {
    await t.test(theme, async () => {
      await call('appearance.set', { theme });
      const exported = await call('appearance.export', {});
      const state = await call('appearance.import', { package: exported });
      const source = await readFile(new URL('../../../features/appearance/src/themes/' + theme + '/theme.css', import.meta.url), 'utf8');
      for (const scheme of ['light', 'dark']) {
        for (const hex of Object.values(exported.manifest.preview[scheme])) assert.match(hex, /^#[0-9a-f]{6}$/);
        assert.deepEqual(effectiveTokens([glide, state.imported.at(-1).css], scheme), effectiveTokens([source], scheme));
      }
    });
  }
});

fixTest('preview conversion resolves short hex, RGB, named colours and OKLCH', async t => {
  const { call } = await actionFixture(t, { scratchRoot });
  const colorCss = `:root {
    --bg: #FeD;
    --surface: rgb(100% 0% 50% / 0.4);
    --fg: var(--word, black);
    --word: RebeccaPurple;
    --highlight: oklch(55.29% 0.1129 43.4);
    --border: rgba(10, 20, 30, 0.8);
  }`;
  await call('appearance.import', { name: 'Colour forms', css: colorCss });
  const exported = await call('appearance.export', {});
  assert.deepEqual(exported.manifest.preview.light,
    // The OKLCH value is [168, 90, 56] when rasterized to an sRGB canvas.
    { bg: '#ffeedd', surface: '#ff0080', text: '#663399', accent: '#a85a38', border: '#0a141e' });
  assert.match(exported.css, /--surface: rgb\(100% 0% 50% \/ 0\.4\)/);
});

fixTest('export supports composed CSS past the old 32 KiB ceiling', async t => {
  const { call } = await actionFixture(t, { scratchRoot });
  const css = ":root { --label: '" + 'é'.repeat(5_500) + "'; }";
  await call('appearance.import', { name: 'Fits on input only', css });
  assert.ok(Buffer.byteLength((await call('appearance.export', {})).css) > 32_768);
});

fixTest('delegated export preserves the font bytes and the package re-imports unchanged', async t => {
  const { call, turn } = await actionFixture(t, { scratchRoot });
  // This real font is small enough for one inline MCP result. Larger results use the bridge's pagination.
  const bytes = await readFile(join(katex, '../KaTeX_Size3-Regular.woff2'));
  const starting = await call('appearance.import', { package: fontPackage(bytes) });
  const { results } = await turn([{ toolId: 'appearance.export', input: {}, read: true }]);
  const exported = toolOutput(results[0], 'appearance.export');
  assert.deepEqual(exported.fonts, { [exported.manifest.fonts[0].file]: bytes.toString('base64') });
  proveTool(t, 'appearance.export', 'lobby');
  await call('appearance.remove', { id: starting.theme });
  const restored = await turn([{ toolId: 'appearance.import', input: { package: exported } }]);
  const imported = toolOutput(restored.results[0], 'appearance.import');
  assert.notEqual(imported.theme, starting.theme);
  assert.equal((await call('appearance.get', {})).theme, imported.theme);
  assert.deepEqual((await call('appearance.fonts', { id: imported.theme })).fonts.map(font => font.data), Object.values(exported.fonts));
  proveTool(t, 'appearance.import', 'lobby');
});

fixTest('agent import is delegated in both contexts and activates the theme', async t => {
  const { call, turn } = await actionFixture(t, { scratchRoot });
  const { engineToolCatalog } = await import('../server/project-tools.ts');
  const { parity } = await import('../server/tool-parity.ts');
  const { results } = await turn([{ toolId: 'appearance.import', input: { package: themePackage('Agent Paper') } }]);
  const look = toolOutput(results[0], 'appearance.import');
  assert.equal((await call('appearance.get', {})).theme, look.theme);
  assert.ok(look.themes.some(theme => theme.id === look.theme && theme.name === 'Agent Paper'));
  assert.deepEqual(parity['appearance.import'], { tool: 'appearance.import' });
  for (const inWorkspace of [false, true]) {
    assert.equal(engineToolCatalog(inWorkspace).find(entry => entry.tool === 'appearance.import')?.capability.risk, 'write');
  }
  const guide = await readFile(new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/SKILL.md', import.meta.url), 'utf8');
  assert.match(guide, /appearance\.import/);
});

function invalidFonts(bytes) {
  return [
    ['truncated header', () => bytes.subarray(0, 8)],
    ['signature', font => font.writeUInt32BE(0, 0)],
    ['flavor', font => font.write('fake', 4)],
    ['declared length', font => font.writeUInt32BE(font.length - 1, 8)],
    ['table count', font => font.writeUInt16BE(0, 12)],
    ['zero sfnt size', font => font.writeUInt32BE(0, 16)],
    ['excessive sfnt size', font => font.writeUInt32BE(0xfffffffc, 16)],
  ].map(([name, change]) => {
    const font = Buffer.from(bytes);
    const result = change(font);
    return [name, Buffer.isBuffer(result) ? result : font];
  });
}

fixTest('import validates every required WOFF2 header field', async t => {
  const { request, call } = await actionFixture(t, { scratchRoot });
  for (const [name, bytes] of invalidFonts(await readFile(katex))) {
    await t.test(name, async () => {
      await rejectsAppearance(request, 'import', { package: fontPackage(bytes, name) }, /WOFF2/);
      assert.equal((await call('appearance.get', {})).imported.length, 0);
    });
  }
});

fixTest('stored fonts are validated again for shell reads and export', async t => {
  const { profile, request, call } = await actionFixture(t, { scratchRoot });
  const bytes = await readFile(katex);
  const { theme } = await call('appearance.import', { package: fontPackage(bytes) });
  const storedFile = join(profile, 'appearance-fonts', theme, '0.woff2');
  const id = { id: theme };
  for (const [name, invalid] of invalidFonts(bytes)) {
    await t.test(name, async () => {
      await writeFile(storedFile, invalid);
      await rejectsAppearance(request, 'fonts', id, /WOFF2/);
      await rejectsAppearance(request, 'export', {}, /WOFF2/);
    });
  }
  await t.test('stored size is capped', async () => {
    await writeFile(storedFile, Buffer.alloc(maxPackageFontBytes + 1));
    await rejectsAppearance(request, 'fonts', id, /Font file exceeds/);
  });
});

fixTest('failed font writes never publish a partial directory and clean up staging', async t => {
  const { profile, request, call } = await actionFixture(t, { scratchRoot });
  const fontRoot = join(profile, 'appearance-fonts');
  const upload = fontPackage(await readFile(katex));
  upload.fonts['fonts/second.woff2'] = upload.fonts[fontPath];
  upload.manifest.fonts = [...upload.manifest.fonts, { ...upload.manifest.fonts[0], file: 'fonts/second.woff2' }];
  let partiallyPublished;
  const originalWrite = fs.writeFile;
  const restore = mockBuiltin(t, fs, 'writeFile', async (path, ...args) => {
    if (typeof path === 'string' && path.startsWith(fontRoot) && path.endsWith('/1.woff2')) {
      partiallyPublished = (await readdir(fontRoot)).some(entry => entry.startsWith('custom-'));
      throw Object.assign(new Error('Injected font write failure'), { code: 'EIO' });
    }
    return originalWrite(path, ...args);
  });
  try {
    assert.notEqual((await requestAppearance(request, 'import', { package: upload })).status, 200);
  } finally { restore(); }
  assert.deepEqual({ partiallyPublished, files: await readdir(fontRoot) }, { partiallyPublished: false, files: [] });
  assert.equal((await call('appearance.get', {})).imported.length, 0);
});

fixTest('a failed font deletion leaves the settings and active theme intact', async t => {
  const { profile, request, call } = await actionFixture(t, { scratchRoot });
  const { theme } = await call('appearance.import', { package: fontPackage(await readFile(katex)) });
  const dir = join(profile, 'appearance-fonts', theme);
  const rm = fs.rm;
  const restore = mockBuiltin(t, fs, 'rm', (path, ...args) => {
    if (path === dir) throw Object.assign(new Error('Injected font delete failure'), { code: 'EIO' });
    return rm(path, ...args);
  });
  try {
    assert.notEqual((await requestAppearance(request, 'remove', { id: theme })).status, 200);
  } finally { restore(); }
  assert.equal((await call('appearance.get', {})).theme, theme, 'Failed font deletion must not commit settings');
  await call('appearance.remove', { id: theme });
  assert.deepEqual(await readdir(join(profile, 'appearance-fonts')), []);
});

fixTest('font storage refuses a linked root on import', async t => {
  const { profile, request } = await actionFixture(t, { scratchRoot });
  const fixtureDir = join(profile, 'fixture-fonts');
  await mkdir(fixtureDir, { recursive: true });
  await symlink(fixtureDir, join(profile, 'appearance-fonts'), 'dir');
  await rejectsAppearance(request, 'import', { package: fontPackage(await readFile(katex)) }, /font storage|symlink/i);
  assert.deepEqual(await readdir(fixtureDir), []);
});

for (const [name, relative, kind] of [
  ['root', () => [], 'dir'], ['theme directory', id => [id], 'dir'], ['font file', id => [id, '0.woff2'], 'file'],
]) {
  fixTest('font storage refuses a linked ' + name + ' on read and removal', async t => {
    const { profile, request, call } = await actionFixture(t, { scratchRoot });
    const { theme } = await call('appearance.import', { package: fontPackage(await readFile(katex)) });
    const path = join(profile, 'appearance-fonts', ...relative(theme));
    const original = join(profile, 'fixture-fonts');
    await rename(path, original);
    await symlink(original, path, kind);
    await t.test('read refuses the link', () => rejectsAppearance(request, 'fonts', { id: theme }, /font storage|symlink/i));
    await t.test('remove refuses the link', () => rejectsAppearance(request, 'remove', { id: theme }, /font storage|symlink/i));
  });
}

fixTest('manifest cap counts UTF-8 bytes', () => {
  const upload = themePackage('Manifest ceiling');
  const overhead = Buffer.byteLength(JSON.stringify({ ...upload.manifest, extra: '' }));
  const available = maxManifestBytes - overhead;
  const edge = 'é'.repeat(Math.floor(available / 2)) + 'x'.repeat(available % 2);
  const check = extra => checkThemePackage({ ...upload, manifest: { ...upload.manifest, extra }, files: {} });
  assert.equal(check(edge).ok, true);
  assert.match(check(edge + 'é').error ?? '', /manifest\.json/i);
});

fixTest('only known swatch fields survive import and settings reads', async t => {
  const { profile, call } = await actionFixture(t, { scratchRoot });
  const upload = themePackage('Clean swatches');
  const swatch = { bg: '#123456', surface: '#123456', text: '#123456', accent: '#123456', border: '#123456' };
  const expected = { light: swatch, dark: swatch };
  upload.manifest.preview = { light: { ...swatch, extra: 'omit' }, dark: swatch, ghost: swatch };
  const imported = await call('appearance.import', { package: upload });
  assert.deepEqual(imported.imported[0].preview, expected);
  const file = join(profile, 'appearance.json');
  const settings = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(settings.imported[0].preview, expected);
  settings.imported[0].preview = upload.manifest.preview;
  await writeFile(file, JSON.stringify(settings));
  assert.deepEqual((await call('appearance.get', {})).imported[0].preview, expected);
});

fixTest('the decoded font limit excludes base64 padding', async t => {
  const { call } = await actionFixture(t, { scratchRoot });
  const font = await readFile(katex);
  const upload = themePackage('Font ceiling');
  upload.manifest.fonts = [];
  upload.fonts = {};
  const sizes = [37_501, 37_501, 37_501, 37_501, 37_499, 37_499, 37_499, 37_499];
  for (const [index, size] of sizes.entries()) {
    // Add a WOFF2 private data block, leaving the actual glyph tables unchanged.
    const bytes = Buffer.alloc(size);
    font.copy(bytes);
    const offset = (font.length + 3) & ~3;
    bytes.writeUInt32BE(size, 8);
    bytes.writeUInt32BE(offset, 40);
    bytes.writeUInt32BE(size - offset, 44);
    const file = 'fonts/font-' + index + '.woff2';
    upload.fonts[file] = bytes.toString('base64');
    upload.manifest.fonts.push({ family: 'Fixture ' + index, file });
  }
  const { theme } = await call('appearance.import', { package: upload });
  assert.equal((await call('appearance.fonts', { id: theme })).fonts.reduce((sum, item) => sum + Buffer.from(item.data, 'base64').length, 0), 300_000);
  const exported = await call('appearance.export', {});
  assert.deepEqual(Object.values(exported.fonts), Object.values(upload.fonts));
  await call('appearance.remove', { id: theme });
  await call('appearance.import', { package: exported });

});

fixTest('id allocation retries settings and on-disk collisions without overwriting fonts', async t => {
  const { profile, call } = await actionFixture(t, { scratchRoot });
  const realUUID = crypto.randomUUID;
  const makeId = prefix => prefix + '-0000-4000-8000-000000000000';
  async function importWithIds(input, ids) {
    const restore = mockBuiltin(t, crypto, 'randomUUID', (...args) => {
      // Limit the deterministic sequence to the appearance store, not its lock and JSON writer.
      const caller = new Error().stack.split('\n').slice(2).find(line => !line.includes('node:internal/test_runner/mock'));
      if (caller?.includes('/server/appearance.ts:')) return ids.length ? makeId(ids.shift()) : realUUID(...args);
      return realUUID(...args);
    });
    try { return await call('appearance.import', input); } finally { restore(); }
  }
  const upload = fontPackage(await readFile(katex));
  const first = await importWithIds({ package: upload }, ['11111111']);
  const root = join(profile, 'appearance-fonts');
  const orphan = join(root, 'custom-22222222');
  await mkdir(orphan);
  await writeFile(join(orphan, '0.woff2'), 'untouched');
  const second = await importWithIds({ package: fontPackage(await readFile(katex), 'Next') }, ['11111111', '22222222', '33333333']);
  assert.equal(second.theme, 'custom-33333333', 'Font-bearing import must skip stored and on-disk IDs');
  const pasted = await importWithIds({ name: 'Pasted', css: packageCss }, ['33333333', '44444444']);
  assert.equal(pasted.theme, 'custom-44444444', 'Pasted CSS must also skip a stored ID');
  await call('appearance.remove', { id: second.theme });
  assert.equal(await readFile(join(orphan, '0.woff2'), 'utf8'), 'untouched');
  assert.equal((await call('appearance.fonts', { id: first.theme })).fonts[0].data, upload.fonts[fontPath]);
});

fixTest('the package dialog explains the manifest limit and both-mode requirements', async t => {
  const { tab } = await appearancePage(t);
  await openTab(tab, 'Themes');
  await tab.getByRole('button', { name: 'What a theme needs' }).click();
  const guide = await tab.getByRole('dialog', { name: 'What a theme needs' }).innerText();
  assert.match(guide, /manifest\.json[\s\S]*font files/);
  assert.match(guide, /Required tokens[\s\S]*both light and dark/);
  assert.match(guide, /additional custom properties/i);
});

fixTest('dark mode must declare required tokens unless they are shared in root', async t => {
  const { request } = await actionFixture(t, { scratchRoot });
  const css = packageCss.replace('--highlight: #2266ff;', '').replace(':root[data-color-scheme="dark"]',
    ':root[data-color-scheme="light"] { --highlight: #2266ff; }\n:root[data-color-scheme="dark"]');
  await rejectsAppearance(request, 'import', { package: themePackage('Light-only accent', css) }, /missing:.*--highlight/i);
});

fixTest('an explicit manifest schemes list must describe both modes', async t => {
  const { request } = await actionFixture(t, { scratchRoot });
  const upload = themePackage('Bad schemes');
  upload.manifest.schemes = ['light'];
  await rejectsAppearance(request, 'import', { package: upload }, /schemes.*light and dark/i);
});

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
  const sources = ['src/styles/shell.css', 'src/styles/pages.css', 'src/styles/workspace.css',
    '../../features/terminal/src/react/terminal.css', '../../features/design/src/react/design.css',
    '../../features/observability/src/react/memory-chip.css'];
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

test('Appearance 2: the accent swatch shows the effective accent and resets to the theme accent', { timeout: 60_000 }, async t => {
  const { tab, call } = await appearancePage(t);
  const swatch = tab.getByLabel('Accent color', { exact: true });
  const reset = tab.getByRole('button', { name: 'Reset to default accent' });
  // The radio changes before the save ends, and a reload cancels a save that is still waiting.
  const saved = tab.waitForResponse(response => response.ok() && response.url().endsWith('/api/tools/call')
    && response.request().postDataJSON()?.tool === 'appearance.set', { timeout: 8000 });
  await Promise.all([saved, choice(tab, 'Color mode', 'Dark').check()]);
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
  assert.equal((await call('appearance.get', {})).accent, null, 'Reset did not save the theme accent');
});

test('Appearance 2: imported cards preview their own colours, and every theme fits the page without sideways scrolling', { timeout: 90_000 }, async t => {
  const { tab, call } = await appearancePage(t);
  await tab.setViewportSize({ width: 1100, height: 900 });
  await call('appearance.import', { name: 'Navy', css: ':root { --bg: #123456; --surface: #234567; --highlight: #abcdef; }' });
  for (const name of ['Extra one', 'Extra two', 'Extra three']) await call('appearance.import', { name, css: ':root { --surface: #eeeeee; }' });
  await tab.reload();
  await openTab(tab, 'Themes');
  const navyCard = card(tab, 'Navy');
  assert.equal(await style(navyCard.locator('.appearance-preview-half').first(), 'backgroundColor'), 'rgb(18, 52, 86)',
    'An imported card previews its base theme instead of its own colours');
  assert.equal(await style(navyCard.locator('.appearance-preview-rail i').first(), 'backgroundColor'), 'rgb(171, 205, 239)');
  const row = tab.locator('.appearance-themes');
  const total = (await call('appearance.get', {})).themes.length;
  for (const width of [1100, 390]) {
    await tab.setViewportSize({ width, height: 900 });
    const fit = await row.evaluate(el => {
      const box = el.getBoundingClientRect();
      const shown = [...el.children].filter(item => {
        const size = item.getBoundingClientRect();
        return size.width > 0 && size.left >= box.left - 1 && size.right <= box.right + 1;
      });
      const root = document.documentElement;
      return { shown: shown.length, grid: el.scrollWidth - el.clientWidth, page: root.scrollWidth - root.clientWidth };
    });
    assert.deepEqual(fit, { shown: total, grid: 0, page: 0 }, `${width}px: not every theme card is visible without sideways scrolling`);
  }
  assert.equal(await tab.getByRole('heading', { name: 'Add a theme' }).isVisible(), true);
});

test('Appearance 2: a theme package uploads as a folder or files, with fonts, and bad packages are refused with a reason', { timeout: 120_000 }, async t => {
  const { tab, call } = await appearancePage(t);
  const root = join(scratchRoot, 'packages-' + Date.now());
  const paper = await packageFolder(root, 'paper');
  await openTab(tab, 'Themes');
  await tab.getByLabel('Upload theme folder').setInputFiles(paper);
  await choice(tab, 'Themes', 'Paper').waitFor();
  assert.equal(await checked(tab, 'Themes'), 'Paper');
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
    await tab.getByLabel('Upload theme files').setInputFiles(files);
    await tab.getByRole('alert').filter({ hasText: reason }).waitFor();
    assert.equal(await checked(tab, 'Themes'), 'Paper', name + ' changed the active theme');
  }
  const again = await packageFolder(root, 'paper-files', { manifest: { ...packageManifest, name: 'Paper files' } });
  await tab.getByLabel('Upload theme files').setInputFiles(['manifest.json', 'theme.css', 'fonts/package-serif.woff2'].map(file => join(again, file)));
  await choice(tab, 'Themes', 'Paper files').waitFor();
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
  await openTab(tab, 'Themes');
  await tab.getByRole('button', { name: 'Export theme folder' }).click();
  await waitFor(tab, () => Object.keys(window.__written).some(file => file.endsWith('theme.css')));
  const written = await tab.evaluate(() => window.__written);
  const prefix = Object.keys(written).find(file => file.endsWith('manifest.json')).replace(/manifest\.json$/, '');
  const manifest = JSON.parse(written[prefix + 'manifest.json']);
  assert.equal(manifest.name, 'Glide');
  assert.ok(validateThemeCss(written[prefix + 'theme.css']).ok, 'The exported theme.css fails its own import rules');
  assert.match(written[prefix + 'theme.css'], /:root\[data-color-scheme="dark"\]/);

  await tab.getByRole('button', { name: 'What a theme needs' }).click();
  const dialog = tab.getByRole('dialog', { name: 'What a theme needs' });
  await dialog.waitFor();
  const text = await dialog.innerText();
  for (const file of ['manifest.json', 'theme.css', 'fonts/']) assert.ok(text.includes(file), 'The guide does not explain ' + file);
  const { themeTokens } = await import('@jenzi/appearance/contract');
  for (const token of themeTokens.filter(token => token.required)) assert.ok(text.includes(token.name), 'The guide does not list ' + token.name);
  await tab.evaluate(() => { delete window.showDirectoryPicker; });
  const downloads = [];
  tab.on('download', download => downloads.push(download.suggestedFilename()));
  await dialog.getByRole('button', { name: 'Download template' }).click();
  await tab.waitForTimeout(1500);
  assert.deepEqual(downloads.sort(), ['manifest.json', 'theme.css'], 'The template did not download as manifest.json and theme.css');
});

test('Appearance 2: agents can export the active theme, and the guide documents it', { timeout: 90_000 }, async t => {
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

fixTest('browser and agent export the same saved look', async t => {
  const { tab, call, turn } = await appearancePage(t);
  const bytes = await readFile(join(katex, '../KaTeX_Size3-Regular.woff2'));
  await call('appearance.import', { package: fontPackage(bytes) });
  await call('appearance.set', { mode: 'dark', accent: '#526a94' });
  await tab.reload();
  await openTab(tab, 'Themes');
  await choice(tab, 'Themes', 'Paper').waitFor();
  await tab.evaluate(() => {
    window.__exportFiles = {};
    const dir = (path = '') => ({
      getDirectoryHandle: async name => dir(path + name + '/'),
      getFileHandle: async name => ({ createWritable: async () => ({
        write: async data => { window.__exportFiles[path + name] = Array.from(new Uint8Array(await new Blob([data]).arrayBuffer())); },
        close: async () => {},
      }) }),
    });
    window.showDirectoryPicker = async () => dir();
  });
  await tab.getByRole('button', { name: 'Export theme folder' }).click();
  await waitFor(tab, () => Object.keys(window.__exportFiles).length === 3);
  const files = Object.fromEntries(Object.entries(await tab.evaluate(() => window.__exportFiles))
    .map(([path, data]) => [path.slice(path.indexOf('/') + 1), Buffer.from(data)]));
  const manifest = JSON.parse(files['manifest.json'].toString('utf8'));
  const { results } = await turn([{ toolId: 'appearance.export', input: {}, read: true }]);
  const exported = toolOutput(results[0], 'appearance.export');
  assert.deepEqual(manifest, exported.manifest);
  assert.equal(files['theme.css'].toString('utf8'), exported.css);
  assert.match(exported.css, /--highlight: #526a94/);
  const [savedFont] = manifest.fonts;
  assert.match(savedFont.file, /^fonts\/[^/]+\.woff2$/);
  assert.deepEqual(Object.keys(files).filter(path => path.startsWith('fonts/')), [savedFont.file]);
  assert.deepEqual(exported.fonts, { [savedFont.file]: bytes.toString('base64') });
  assert.deepEqual(files[savedFont.file], bytes);
});

fixTest('a multi-font package can exceed the old total font limit', async t => {
  const { call } = await actionFixture(t, { scratchRoot });
  const original = await readFile(katex);
  const font = Buffer.alloc(150_001);
  original.copy(font);
  const offset = (original.length + 3) & ~3;
  font.writeUInt32BE(font.length, 8);
  font.writeUInt32BE(offset, 40);
  font.writeUInt32BE(font.length - offset, 44);
  const fonts = [1, 2].map(index => ({ family: 'Fixture ' + index, file: 'fonts/fixture-' + index + '.woff2' }));
  const upload = { manifest: { name: 'Larger fonts', fonts }, css: packageCss,
    fonts: Object.fromEntries(fonts.map(({ file }) => [file, font.toString('base64')])) };
  const { theme } = await call('appearance.import', { package: upload });
  assert.equal((await call('appearance.fonts', { id: theme })).fonts.length, fonts.length);
});

fixTest('the shared contract keeps Jenzi font URLs and cross-sheet scheme precedence', async () => {
  const { effectiveTokens } = await import('@jenzi/appearance/contract');
  const rules = ':root { --bg: white; } :root[data-color-scheme="dark"] { --bg: black; }';
  const url = 'https://fonts.googleapis.com/css2';
  const css = suffix => `@import url('${url}${suffix}'); ${rules}`;
  assert.ok(validateThemeCss(css('?family=DM+Sans:wght@400;500&display=swap')).ok);
  for (const suffix of ['', '?', '?family=a/b', '?family=a?b', '/../css2?family=a', '?family=a#fragment']) {
    assert.equal(validateThemeCss(css(suffix)).ok, false, suffix);
  }
  const sheets = [rules, ':root { --bg: red; }'];
  assert.equal(effectiveTokens(sheets, 'light').get('--bg'), 'red');
  assert.equal(effectiveTokens(sheets, 'dark').get('--bg'), 'black');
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
  const bottoms = await links.evaluate(summary => {
    const navBox = summary.closest('.cms-nav').getBoundingClientRect();
    const foot = summary.closest('.cms-foot, .jenzi-sidebar-foot').getBoundingClientRect();
    return { nav: Math.round(navBox.bottom), foot: Math.round(foot.bottom) };
  });
  assert.ok(Math.abs(bottoms.nav - bottoms.foot) <= 12, `Sidebar links are not pinned to the bottom (${JSON.stringify(bottoms)})`);
  await links.click();
  const scroll = await nav.locator('.jini-admin-sidebar-link-options').evaluate(options => ({
    overflow: getComputedStyle(options).overflowY, maxHeight: getComputedStyle(options).maxHeight,
  }));
  assert.deepEqual(scroll, { overflow: 'visible', maxHeight: 'none' }, 'Sidebar links scroll inside the scrolling sidebar');
  await links.click();
  await tab.setViewportSize({ width: 1440, height: 950 });
  await links.click();
  await nav.getByRole('checkbox', { name: 'Trash', exact: true }).check();
  await nav.getByRole('link', { name: 'Trash', exact: true }).waitFor();
});

test('a pending theme file cannot overwrite a newer upload or pasted CSS', { timeout: 90_000 }, async t => {
  const { tab } = await appearancePage(t);
  await openTab(tab, 'Theme files');
  await tab.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'slow.css') await new Promise(resolve => { window.releaseThemeFile = resolve; });
      return read.call(this);
    };
  });
  const upload = tab.getByLabel('Upload theme.css');
  const editor = tab.getByLabel('Theme file contents');
  const name = tab.getByLabel('Theme name');
  const pick = (name, css) => upload.setInputFiles({ name, mimeType: 'text/css', buffer: Buffer.from(css) });
  const slow = async () => {
    await pick('slow.css', ':root { --surface: #aaaaaa; }');
    await waitFor(tab, () => typeof window.releaseThemeFile === 'function');
  };
  const release = () => tab.evaluate(async () => {
    window.releaseThemeFile();
    delete window.releaseThemeFile;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const current = async () => [await editor.inputValue(), await name.inputValue()];
  const uploadCss = ':root { --surface: #bbbbbb; }';
  const pastedCss = ':root { --surface: #cccccc; }';
  await slow();
  await pick('latest.css', uploadCss);
  await waitFor(tab, css => document.querySelector('.appearance-css').value === css, uploadCss);
  await release();
  const afterUpload = await current();

  await slow();
  await editor.fill(pastedCss);
  await release();
  assert.deepEqual([afterUpload, await current()], [[uploadCss, 'latest'], [pastedCss, afterUpload[1]]]);
});

test('a theme folder reports a missing font without substituting a file from another directory', { timeout: 90_000 }, async t => {
  const { tab, call } = await appearancePage(t);
  const root = join(scratchRoot, 'folder-font-' + Date.now());
  const folder = await packageFolder(root, 'paper', { font: false });
  await mkdir(join(folder, 'backups'));
  await writeFile(join(folder, 'backups/package-serif.woff2'), await readFile(katex));

  await openTab(tab, 'Themes');
  await tab.getByLabel('Upload theme folder').setInputFiles(folder);
  await choice(tab, 'Themes', 'Paper').waitFor();
  assert.deepEqual((await call('appearance.get', {})).imported.find(theme => theme.name === 'Paper').fonts ?? [], []);
  await tab.getByText(/Not used:.*fonts\/package-serif\.woff2/).waitFor();
});

fixTest('Glass export keeps active navigation ink readable with a white accent', async t => {
  const { call } = await actionFixture(t, { scratchRoot });
  const { effectiveTokens } = await import('@jenzi/appearance/contract');
  const { resolveToken } = await import('@jini-ai/theming');
  const colors = (css, scheme) => {
    const tokens = effectiveTokens([css], scheme);
    return { accent: resolveToken(tokens, '--highlight'),
      ink: resolveToken(tokens, '--nav-pill-ink') || resolveToken(tokens, '--highlight-ink'),
      highlightInk: resolveToken(tokens, '--highlight-ink') };
  };
  await call('appearance.set', { theme: 'glass', accent: null });
  const shipped = await call('appearance.export', {});
  for (const scheme of ['light', 'dark']) {
    assert.deepEqual(colors(shipped.css, scheme), { accent: '#e8741a', ink: '#ffffff', highlightInk: '#ffffff' });
  }
  await call('appearance.set', { theme: 'glass', accent: '#ffffff' });
  const exported = await call('appearance.export', {});
  const imported = await call('appearance.import', { package: { ...exported, manifest: { ...exported.manifest, name: 'White accent' } } });
  const css = imported.imported.find(theme => theme.id === imported.theme).css;
  for (const scheme of ['light', 'dark']) {
    const { accent, ink, highlightInk } = colors(css, scheme);
    assert.equal(accent, '#ffffff');
    assert.notEqual(highlightInk, accent);
    assert.equal(ink, highlightInk);
  }
});
