import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const waitFor = (tab, predicate, arg) => tab.waitForFunction(predicate, arg, { timeout: 8000 });
const computed = node => node.evaluate(el => {
  const { backgroundColor, color, fontFamily, borderTopLeftRadius } = getComputedStyle(el);
  return { backgroundColor, color, fontFamily, borderTopLeftRadius };
});
const choice = (tab, group, name) => tab.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true });
const checked = async (tab, group) => tab.getByRole('radiogroup', { name: group }).getByRole('radio', { checked: true }).getAttribute('aria-label');

test('Appearance switches design system, mode and font on Jini components and shell pages, live and persisted per install', { timeout: 150_000 }, async t => {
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
  const entry = nav.getByRole('link', { name: 'Appearance', exact: true });
  assert.equal(await entry.count(), 1, 'The look cannot be changed: Administration has no Appearance page');
  await entry.click();
  assert.equal(await checked(tab, 'Design system'), 'Glide', 'Glide is the default design system');
  await choice(tab, 'Color mode', 'Light').check();
  await tab.getByRole('button', { name: 'Toggle assistant' }).click();
  const surfaces = {
    sidebar: () => tab.locator('.cms-nav'),
    button: () => tab.getByRole('button', { name: 'Save secret' }),
    secretsCard: () => tab.locator('.jenzi-secrets form'),
    chatDock: () => tab.locator('.admin-chat-dock .jini-chat-pane'),
    designToolbar: () => toolbar,
  };
  // Navigate inside the app (no reload) so every reading proves the change applied live.
  async function snapshot() {
    await nav.getByRole('link', { name: 'Secrets', exact: true }).click();
    await surfaces.button().waitFor();
    const values = {};
    for (const key of ['sidebar', 'button', 'secretsCard', 'chatDock']) values[key] = await computed(surfaces[key]());
    await nav.getByRole('link', { name: 'Design', exact: true }).click();
    await toolbar.waitFor();
    values.designToolbar = await computed(toolbar);
    await entry.click();
    await tab.getByRole('radiogroup', { name: 'Design system' }).waitFor();
    return values;
  }
  const light = await snapshot();
  assert.equal(light.button.backgroundColor, 'rgb(0, 0, 0)', 'Glide light keeps primary buttons black');
  await choice(tab, 'Color mode', 'Dark').check();
  await waitFor(tab, () => document.documentElement.dataset.colorScheme === 'dark');
  const dark = await snapshot();
  for (const key of Object.keys(light)) assert.notEqual(dark[key].backgroundColor, light[key].backgroundColor, key + ' did not react to the color mode');
  await choice(tab, 'Design system', 'Mono').check();
  const mono = await snapshot();
  for (const key of Object.keys(dark)) assert.notDeepEqual(mono[key], dark[key], key + ' did not react to the design system');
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
  const state = toolOutput(results[1], 'appearance.get');
  assert.deepEqual({ theme: state.theme, mode: state.mode, font: state.font, accent: state.accent },
    { theme: 'classic', mode: 'dark', font: 'geist', accent: '#99bb55' });
  assert.ok(state.themes.some(theme => theme.id === 'glide'), 'appearance.get lists the available design systems');
  await waitFor(tab, () => location.pathname === '/appearance' && document.documentElement.dataset.jenziTheme === 'classic');
  assert.equal(await checked(tab, 'Design system'), 'Classic', 'The agent change did not reach the open window');
  await restartShell();
  const fresh = await page('/appearance');
  await fresh.getByRole('radiogroup', { name: 'Design system' }).waitFor();
  await waitFor(fresh, () => document.documentElement.dataset.colorScheme === 'dark');
  assert.equal(await checked(fresh, 'Design system'), 'Classic');
  assert.equal(await checked(fresh, 'Color mode'), 'Dark');
  assert.equal(await checked(fresh, 'Font'), 'Geist');
  assert.equal(await fresh.getByLabel('Accent colour').inputValue(), '#99bb55');
  assert.match(await fresh.locator('body').evaluate(el => getComputedStyle(el).fontFamily), /Geist/);
});

test('Appearance imports only token-only theme.css, applies it, and exports, duplicates and removes themes', { timeout: 150_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  const { page, restartShell } = await actionFixture(t, { scratchRoot });
  const tab = await page('/appearance');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  await tab.emulateMedia({ colorScheme: 'light' });
  await tab.getByRole('link', { name: 'Settings', exact: true }).waitFor();
  const css = tab.getByLabel('Theme CSS');
  assert.equal(await css.count(), 1, 'The Appearance page has no theme.css import');
  const submit = tab.getByRole('button', { name: 'Import theme.css', exact: true });
  const themes = tab.getByRole('radiogroup', { name: 'Design system' }).getByRole('radio');
  await choice(tab, 'Color mode', 'Light').check();
  for (const input of ['body{display:none}', ':root{display:none}', ':root{--surface:url(https://invalid.example/image)}',
    '@import "https://invalid.example/theme.css";', ':root{--bg:red}</style><script>alert(1)</script>']) {
    await css.fill(input);
    await submit.click();
    await tab.getByRole('alert').filter({ hasText: /custom propert|token/i }).waitFor();
    assert.equal(await tab.locator('body').evaluate(el => getComputedStyle(el).display), 'block');
    assert.equal(await themes.count(), 3, 'A rejected theme was added: ' + input);
  }
  await tab.getByLabel('Theme name').fill('Mint test');
  await css.fill(':root { --surface: #afefd7; }\n:root[data-color-scheme="dark"] { --surface: #102e2a; }');
  await submit.click();
  await choice(tab, 'Design system', 'Mint test').waitFor();
  assert.equal(await checked(tab, 'Design system'), 'Mint test');
  const card = tab.locator('.appearance-panel').first();
  await waitFor(tab, () => getComputedStyle(document.querySelector('.appearance-panel')).backgroundColor === 'rgb(175, 239, 215)');
  assert.equal(await card.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(175, 239, 215)');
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
  await choice(fresh, 'Design system', 'Mint test').waitFor();
  assert.equal(await checked(fresh, 'Design system'), 'Mint test');
  await fresh.getByRole('button', { name: 'Remove Mint test' }).click();
  await choice(fresh, 'Design system', 'Mint test').waitFor({ state: 'detached' });
  assert.equal(await checked(fresh, 'Design system'), 'Glide');
  await fresh.getByRole('button', { name: 'Duplicate', exact: true }).click();
  assert.match(await fresh.getByLabel('Theme CSS').inputValue(), /--font-ui/);
  assert.equal(await fresh.getByLabel('Theme name').inputValue(), 'Glide copy');
  await fresh.getByRole('button', { name: 'Import theme.css', exact: true }).click();
  await choice(fresh, 'Design system', 'Glide copy').waitFor();
  await fresh.getByLabel('Upload theme.css').setInputFiles({ name: 'other.css', mimeType: 'text/css', buffer: Buffer.from(':root { --surface: #789abc; }') });
  assert.match(await fresh.getByLabel('Theme CSS').inputValue(), /#789abc/);
});
