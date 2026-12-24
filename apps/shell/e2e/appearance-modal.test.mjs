import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

// The "What a theme needs" guide must look like the rest of Jenzi in every built-in
// theme: a themed modal over a dimmed page, one close action, and a fixed header over a body that
// scrolls without clipping its first line. Set JENZI_MODAL_SHOTS to a folder to keep screenshots.
const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const shots = process.env.JENZI_MODAL_SHOTS;
const choice = (tab, group, name) => tab.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true });
const openTab = (tab, name) => tab.getByRole('tab', { name, exact: true }).click();

/** Resolve theme tokens to the computed colours the browser paints right now. */
const tokens = tab => tab.evaluate(() => {
  const probe = document.createElement('span');
  document.body.append(probe);
  const read = name => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const values = { surface: read('--surface'), border: read('--border'), overlay: read('--overlay'), fg: read('--fg') };
  probe.remove();
  return values;
});

/** Everything the test checks about the open guide, read in one pass. */
const measure = dialog => dialog.evaluate(element => {
  const css = getComputedStyle(element);
  const backdrop = getComputedStyle(element, '::backdrop');
  const body = element.querySelector('.appearance-guide-body');
  const header = element.querySelector('.appearance-guide-head');
  const first = body?.querySelector('p');
  const box = element.getBoundingClientRect();
  const bodyBox = body?.getBoundingClientRect();
  const firstBox = first?.getBoundingClientRect();
  const closers = [...element.querySelectorAll('button')]
    .filter(button => /^(close|done)$/i.test((button.getAttribute('aria-label') ?? button.textContent ?? '').trim()));
  const template = [...element.querySelectorAll('button')].find(button => /download template/i.test(button.textContent ?? ''));
  const templateCss = template && getComputedStyle(template);
  const dock = document.querySelector('.admin-chat-dock');
  const dockBox = dock?.getBoundingClientRect();
  const dockHit = dockBox && dockBox.width > 0
    ? document.elementFromPoint(dockBox.left + dockBox.width / 2, dockBox.top + dockBox.height / 2) : null;
  return {
    modal: element.matches(':modal'),
    borderWidth: css.borderTopWidth, borderStyle: css.borderTopStyle, borderColor: css.borderTopColor,
    background: css.backgroundColor, color: css.color, radius: parseFloat(css.borderTopLeftRadius),
    backdrop: backdrop.backgroundColor,
    closers: closers.length,
    templateBg: templateCss?.backgroundColor, templateRadius: templateCss ? parseFloat(templateCss.borderTopLeftRadius) : 0,
    templateFont: templateCss?.fontFamily, pageFont: getComputedStyle(document.body).fontFamily,
    hasHeader: !!header, bodyScrolls: !!body && getComputedStyle(body).overflowY !== 'visible' && body.scrollHeight > body.clientHeight,
    scrollTop: body?.scrollTop ?? -1,
    firstVisible: !!bodyBox && !!firstBox && firstBox.top >= bodyBox.top - 0.5 && firstBox.top < bodyBox.bottom && firstBox.top >= box.top,
    headerAboveBody: !!header && !!bodyBox && header.getBoundingClientRect().bottom <= bodyBox.top + 0.5,
    insideViewport: box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth,
    dockCovered: dockHit === null || dockHit === element || element.contains(dockHit),
  };
});

const looks = [
  ['Glide', 'Light'], ['Glide', 'Dark'], ['Mono', 'Light'], ['Mono', 'Dark'], ['Classic', 'Light'], ['Classic', 'Dark'],
];

test('Appearance modal: the theme guide is a themed modal with one close and a fixed header', { timeout: 150_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  const fixture = await actionFixture(t, { scratchRoot });
  const tab = await fixture.page('/appearance');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  await tab.emulateMedia({ colorScheme: 'light' });
  await tab.getByRole('radiogroup', { name: 'Color mode' }).waitFor();
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await dock.waitFor();
  if (shots) await mkdir(shots, { recursive: true });

  const failures = [];
  for (const [theme, mode] of looks) {
    await openTab(tab, 'Themes');
    await choice(tab, 'Themes', theme).check();
    await openTab(tab, 'UI');
    await choice(tab, 'Color mode', mode).check();
    await tab.waitForFunction(scheme => document.documentElement.dataset.colorScheme === scheme, mode.toLowerCase());
    await openTab(tab, 'Themes');
    await tab.getByRole('button', { name: 'What a theme needs' }).click();
    const dialog = tab.getByRole('dialog', { name: 'What a theme needs' });
    await dialog.waitFor();
    await tab.waitForTimeout(150);
    const want = await tokens(tab);
    const got = await measure(dialog);
    if (shots) await tab.screenshot({ path: join(shots, `${theme.toLowerCase()}-${mode.toLowerCase()}.png`) });
    const look = `${theme} ${mode}`;
    const check = (ok, message) => { if (!ok) failures.push(`${look}: ${message}`); };
    check(got.modal, 'the guide is not a modal dialog');
    check(got.borderWidth === '1px' && got.borderStyle === 'solid', `UA border instead of a 1px theme border (${got.borderWidth} ${got.borderStyle})`);
    check(got.borderColor === want.border, `border ${got.borderColor} is not --border ${want.border}`);
    check(got.background === want.surface, `background ${got.background} is not --surface ${want.surface}`);
    check(got.color === want.fg, `text ${got.color} is not --fg ${want.fg}`);
    check(got.radius > 0, 'square corners: the dialog has no theme radius');
    check(got.backdrop === want.overlay, `backdrop ${got.backdrop} is not --overlay ${want.overlay}`);
    check(got.closers === 1, `${got.closers} close actions (want exactly one)`);
    check(got.templateBg !== 'rgb(239, 239, 239)' && got.templateRadius > 0, `"Download template" is a plain browser button (${got.templateBg}, radius ${got.templateRadius})`);
    check(got.templateFont === got.pageFont, `"Download template" uses ${got.templateFont}, not the page font`);
    check(got.hasHeader && got.headerAboveBody, 'no fixed header above the scrolling body');
    check(got.bodyScrolls, 'the body does not scroll on its own');
    check(got.scrollTop === 0 && got.firstVisible, `the first body line is clipped at scroll 0 (scrollTop ${got.scrollTop})`);
    check(got.insideViewport, 'the dialog runs off the window');
    check(got.dockCovered, 'the assistant dock is not covered by the modal backdrop');
    if (got.hasHeader) {
      const before = await dialog.locator('.appearance-guide-head').boundingBox();
      await dialog.locator('.appearance-guide-body').evaluate(body => { body.scrollTop = body.scrollHeight; });
      const after = await dialog.locator('.appearance-guide-head').boundingBox();
      check(before && after && Math.abs(before.y - after.y) < 1, 'the header moved when the body scrolled');
    }
    await tab.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  }

  // A phone-width window keeps the same shape: inside the window, one close, first line visible.
  await tab.setViewportSize({ width: 390, height: 760 });
  await tab.getByRole('button', { name: 'What a theme needs' }).click();
  const phone = tab.getByRole('dialog', { name: 'What a theme needs' });
  await phone.waitFor();
  const narrow = await measure(phone);
  if (shots) await tab.screenshot({ path: join(shots, 'classic-dark-390.png') });
  if (!narrow.insideViewport) failures.push('390px: the dialog runs off the window');
  if (narrow.closers !== 1) failures.push(`390px: ${narrow.closers} close actions`);
  if (!(narrow.scrollTop === 0 && narrow.firstVisible)) failures.push('390px: the first body line is clipped');
  await phone.getByRole('button', { name: 'Close', exact: true }).click();
  await phone.waitFor({ state: 'hidden' });
  assert.deepEqual(failures, [], 'The theme guide does not look like Jenzi:\n' + failures.join('\n'));
});
