import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

// Visual defects a cloud screenshot run found. Each test measures the rendered page, not the CSS text.
const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const visible = { state: 'visible', timeout: 12_000 };
const waitFor = (tab, predicate, arg) => tab.waitForFunction(predicate, arg, { timeout: 8000 });

async function shell(t) {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated test directory');
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true });
  const app = await fixture.call('apps.create', { name: 'Chore Board', platform: 'react' });
  return { ...fixture, app };
}

/** Sets the look through the agent tool, then reloads so the page boots in it. */
async function look(tab, call, theme, mode) {
  await call('appearance.set', { theme, mode });
  await tab.reload();
  await waitFor(tab, ([id, scheme]) => document.documentElement.dataset.jenziTheme === id
    && document.documentElement.dataset.colorScheme === scheme, [theme, mode]);
}

/**
 * In-page colour helpers. A 1px canvas turns any computed colour (rgb, color(srgb …), oklch) into
 * sRGB bytes; a translucent fill is composited over whatever its ancestors paint behind it.
 */
const colourHelpers = () => {
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const rgba = css => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, under) => top.slice(0, 3).map((value, i) => value * top[3] + under[i] * (1 - top[3])).concat(1);
  const backdrop = el => {
    const layers = [];
    for (let node = el; node; node = node.parentElement) layers.push(rgba(getComputedStyle(node).backgroundColor));
    // Under everything is the browser canvas: white, or Chromium's #121212 in a dark scheme.
    const canvas = document.documentElement.dataset.colorScheme === 'dark' ? [18, 18, 18, 1] : [255, 255, 255, 1];
    return layers.reduceRight((under, top) => over(top, under), canvas);
  };
  const luminance = rgb => rgb.slice(0, 3).map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  return { rgba, over, backdrop, contrast };
};

/** Runs fn(element) in the page once the colour helpers are on window.__jenziColour. */
async function measure(locator, fn) {
  await locator.page().evaluate('window.__jenziColour ??= (' + colourHelpers + ')()');
  return locator.evaluate(fn);
}

test('the floating assistant button never covers the terminal control, on desktop and on a phone', { timeout: 120_000 }, async t => {
  const { app, page } = await shell(t);
  const tab = await page('/workspace?app=' + app.id);
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  for (const size of [{ width: 1440, height: 950 }, { width: 390, height: 844 }]) {
    await tab.setViewportSize(size);
    // The button reads the window size when it renders, so boot the page at this size.
    await tab.reload();
    const terminal = tab.getByRole('button', { name: 'Open terminal', exact: true });
    await terminal.waitFor(visible);
    await terminal.scrollIntoViewIfNeeded();
    const fab = tab.locator('.chat-fab');
    await fab.waitFor(visible);
    const [a, b] = [await terminal.boundingBox(), await fab.boundingBox()];
    const overlaps = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    assert.equal(overlaps, false, `${size.width}x${size.height}: the assistant button ${JSON.stringify(b)} covers Open terminal ${JSON.stringify(a)}`);
    const covered = await tab.locator('.workbench button').evaluateAll((buttons, f) => buttons.filter(button => {
      const r = button.getBoundingClientRect();
      return r.x < f.x + f.width && f.x < r.right && r.y < f.y + f.height && f.y < r.bottom;
    }).map(button => button.textContent), b);
    assert.deepEqual(covered, [], `${size.width}x${size.height}: the assistant button covers workspace buttons`);
  }
});

test('The mobile navigation drawer stays above the floating chat button after a drag', { timeout: 150_000 }, async t => {
  const { page } = await shell(t);
  const tab = await page('/', { waitUntil: 'commit', timeout: 90_000 });
  await tab.setViewportSize({ width: 390, height: 844 });
  const fab = tab.locator('.chat-fab');
  await fab.waitFor({ timeout: 90_000 });
  const start = await fab.boundingBox();
  assert.ok(start);
  await tab.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await tab.mouse.down();
  await tab.mouse.move(70, start.y + start.height / 2, { steps: 8 });
  await tab.mouse.up();
  await tab.waitForFunction(() => document.querySelector('.chat-fab').getBoundingClientRect().right < 272);

  await tab.getByRole('button', { name: 'Open navigation', exact: true }).click();
  const drawer = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  await drawer.waitFor(visible);
  const point = await fab.boundingBox();
  assert.ok(point, 'The floating chat button remains mounted');
  const coversNavigation = await tab.evaluate(({ x, y, width, height }) =>
    Boolean(document.elementFromPoint(x + width / 2, y + height / 2)?.closest('.chat-fab')), point);
  assert.equal(coversNavigation, false, 'An open mobile drawer must receive clicks above the floating chat button');
  await drawer.getByRole('button', { name: 'Close navigation', exact: true }).click();
  await fab.click();
  await tab.getByRole('button', { name: 'Close assistant', exact: true }).waitFor(visible);
});

test('the floating assistant button leaves every app card’s buttons clear', { timeout: 120_000 }, async t => {
  const { page, call } = await shell(t);
  for (const name of ['Two', 'Three']) await call('apps.create', { name, platform: 'react' });
  const tab = await page('/apps');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  await tab.setViewportSize({ width: 1125, height: 737 });
  await tab.reload();
  const fab = tab.locator('.chat-fab');
  await fab.waitFor(visible);
  await tab.locator('.app-grid > li').nth(2).waitFor(visible);
  const b = await fab.boundingBox();
  for (const button of await tab.locator('.app-grid .jini-site-card__actions button').all()) {
    const a = await button.boundingBox();
    assert.ok(a.x + a.width <= b.x, `a card button ${JSON.stringify(a)} is in the assistant button's column ${JSON.stringify(b)}`);
  }

  const reserveVariable = '--jini-chat-fab-reserve';
  const reserve = await tab.evaluate(name => getComputedStyle(document.documentElement).getPropertyValue(name), reserveVariable);
  const content = tab.locator('.jini-admin-content');
  const bottomPadding = () => content.evaluate(element => getComputedStyle(element).paddingBlockEnd);
  assert.ok(parseFloat(reserve) >= b.height, 'The button publishes enough room for the last control');
  assert.equal(await bottomPadding(), reserve);

  await fab.click();
  await tab.waitForFunction(name => !document.documentElement.style.getPropertyValue(name), reserveVariable);
  assert.ok(parseFloat(await bottomPadding()) < parseFloat(reserve), 'Opening the dock gives the page its regular padding');
});

test('the open tab stands out from its strip in Glide dark, Mono dark and Classic dark', { timeout: 120_000 }, async t => {
  const { app, page, call } = await shell(t);
  const tab = await page('/workspace?app=' + app.id);
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  for (const theme of ['glide', 'mono', 'classic']) {
    await tab.goto(new URL('/workspace?app=' + app.id, tab.url()).href, { waitUntil: 'commit' });
    await look(tab, call, theme, 'dark');
    // Sidebar "Jenzi | App": the open segment is a fill on the strip's own fill.
    const strip = nav.getByRole('tablist', { name: 'Sidebar sections' });
    await strip.getByRole('tab', { selected: true }).waitFor(visible);
    const sidebar = await measure(strip, el => {
      const { rgba, over, backdrop, contrast } = window.__jenziColour;
      const selected = el.querySelector('[role="tab"][aria-selected="true"]');
      const under = backdrop(el);
      return contrast(over(rgba(getComputedStyle(selected).backgroundColor), under), under);
    });
    assert.ok(sidebar >= 1.5, `${theme} dark: the open sidebar tab is ${sidebar.toFixed(2)}:1 against its strip (needs 1.5:1)`);

    // Settings: the open tab is marked by its underline on the page.
    await tab.goto(new URL('/settings', tab.url()).href, { waitUntil: 'commit' });
    const settings = tab.getByRole('tablist', { name: 'Settings sections' });
    await settings.getByRole('tab', { selected: true }).waitFor(visible);
    const underline = await measure(settings, el => {
      const { rgba, over, backdrop, contrast } = window.__jenziColour;
      const selected = el.querySelector('[role="tab"][aria-selected="true"]');
      const under = backdrop(el);
      const style = getComputedStyle(selected);
      const fill = over(rgba(style.backgroundColor), under);
      return { width: parseFloat(style.borderBottomWidth), contrast: contrast(over(rgba(style.borderBottomColor), fill), under) };
    });
    assert.ok(underline.width >= 2, `${theme} dark: the open Settings tab has no underline`);
    assert.ok(underline.contrast >= 1.5, `${theme} dark: the open Settings tab underline is ${underline.contrast.toFixed(2)}:1 against the page (needs 1.5:1)`);
  }
});

test('checkboxes follow Mono’s black and white, not the browser’s default blue', { timeout: 120_000 }, async t => {
  const { page, call } = await shell(t);
  const tab = await page('/');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  for (const mode of ['light', 'dark']) {
    await look(tab, call, 'mono', mode);
    const links = tab.locator('.jini-admin-sidebar-links');
    await links.waitFor(visible);
    if (!await links.evaluate(el => el.open)) await links.locator('summary').click();
    const box = links.getByRole('checkbox').first();
    await box.waitFor(visible);
    const accent = await measure(box, el => {
      const value = getComputedStyle(el).accentColor;
      return { value, rgb: value === 'auto' ? null : window.__jenziColour.rgba(value) };
    });
    // "auto" is Chromium's own accent: the blue tick the screenshot run caught.
    assert.notEqual(accent.value, 'auto', `Mono ${mode}: checkboxes use the browser's default accent colour`);
    const [r, g, b] = accent.rgb;
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 8, `Mono ${mode}: checkbox accent ${accent.value} is not grey scale`);
  }
});

test('desktop sidebar app tabs fit Chore Board and title ellipsized long names', { timeout: 120_000 }, async t => {
  const { app, call, page } = await shell(t);
  const tab = await page('/workspace?app=' + app.id);
  await tab.setViewportSize({ width: 1440, height: 950 });
  const strip = tab.getByRole('tablist', { name: 'Sidebar sections' });
  const selected = name => strip.getByRole('tab', { name, exact: true, selected: true });
  const short = selected('Chore Board');
  await short.waitFor(visible);
  await tab.evaluate(() => document.fonts.ready);
  // TabBar renders the text directly in the button, which owns the ellipsis.
  const { scrollWidth, clientWidth } = await short.evaluate(el => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  assert.ok(scrollWidth <= clientWidth, `1440px: the "Chore Board" tab is truncated (${scrollWidth}px in ${clientWidth}px)`);

  const longName = 'Quarterly Neighborhood Maintenance Board'; // 40 characters
  const longApp = await call('apps.create', { name: longName, platform: 'react' });
  await tab.goto(new URL('/workspace?app=' + longApp.id, tab.url()).href);
  const long = selected(longName);
  await long.waitFor(visible);
  await tab.evaluate(() => document.fonts.ready);
  const layout = await long.evaluate(el => ({
    truncated: el.scrollWidth > el.clientWidth,
    overflow: getComputedStyle(el).overflowX,
    textOverflow: getComputedStyle(el).textOverflow,
  }));
  assert.deepEqual(layout, { truncated: true, overflow: 'hidden', textOverflow: 'ellipsis' });
  assert.equal(await long.getAttribute('title'), longName);
});

test('an unavailable app’s sidebar tab shows its whole label', { timeout: 120_000 }, async t => {
  const { page, call } = await shell(t);
  const tab = await page('/workspace?app=nope');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  const strip = tab.getByRole('navigation', { name: 'Jenzi navigation' }).getByRole('tablist', { name: 'Sidebar sections' });
  // Glide (Inter Tight) is the default; Mono's Geist is wider.
  for (const theme of ['glide', 'mono']) {
    await look(tab, call, theme, 'light');
    await tab.locator('main').getByText('This app isn’t available', { exact: true }).waitFor(visible);
    const label = strip.getByRole('tab', { name: 'Unavailable app', exact: true });
    await label.waitFor(visible);
    assert.equal((await label.innerText()).replace(/\s+/g, ' ').trim(), 'Unavailable app');
    for (const item of await strip.getByRole('tab').all()) {
      const { text, scrollWidth, clientWidth } = await item.evaluate(el => ({ text: el.textContent, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
      assert.ok(scrollWidth <= clientWidth, `${theme}: the "${text}" tab is clipped (${scrollWidth}px of text in ${clientWidth}px)`);
    }
  }
});

test('the preview gets most of a 1280x800 window, and a lost-connection message clears on the next good read', { timeout: 120_000 }, async t => {
  const { app, page } = await shell(t);
  // A new app is empty and so opens on Code; ask for Preview.
  const tab = await page('/workspace?app=' + app.id + '&tab=preview');
  await tab.setViewportSize({ width: 1280, height: 800 });
  await tab.reload();
  const surface = tab.locator('.preview-pane .preview-render');
  await surface.waitFor(visible);
  const { height } = await surface.boundingBox();
  assert.ok(height >= 600, `The preview is ${height}px high at 1280x800`);
  // An aborted request is what the browser reports as "Failed to fetch".
  let offline = true;
  await tab.route('**/api/tools/call', route => offline && route.request().postDataJSON()?.tool === 'workspace.read_source'
    ? route.abort() : route.fallback());
  await tab.reload();
  const banner = tab.locator('.workbench-error');
  await banner.waitFor(visible);
  offline = false;
  // A preview update can re-read the source first and clear the message before the press lands.
  await banner.getByRole('button', { name: 'Try again', exact: true }).click({ timeout: 2_500 }).catch(() => {});
  await banner.waitFor({ state: 'detached', timeout: 12_000 });
});

test('admin pages and app admin headings fit and are readable in Classic light', { timeout: 150_000 }, async t => {
  const { app, call, page, url } = await shell(t);
  await call('appearance.set', { theme: 'classic', mode: 'light' });
  const tab = await page('/settings');
  await tab.setViewportSize({ width: 1280, height: 800 });
  const paths = [
    '/settings', '/appearance', '/secrets', '/trash', '/plugins', '/agent-plugins', '/addons/skills', '/addons/integrations',
    ...['database', 'people', 'content', 'settings'].map(section => '/app-admin?app=' + app.slug + '&section=' + section),
  ];
  for (const path of paths) {
    await tab.goto(url + path, { waitUntil: 'domcontentloaded' });
    await waitFor(tab, () => document.documentElement.dataset.jenziTheme === 'classic'
      && document.documentElement.dataset.colorScheme === 'light');
    const heading = tab.getByRole('main').getByRole('heading', { level: 1 }).first();
    await heading.waitFor(visible);
    const result = await measure(heading, element => {
      const { contrast, backdrop, rgba } = window.__jenziColour;
      const width = element.getBoundingClientRect();
      const main = element.closest('main').getBoundingClientRect();
      return { title: element.textContent, contrast: contrast(rgba(getComputedStyle(element).color), backdrop(element)),
        inside: width.left >= main.left && width.right <= main.right };
    });
    assert.ok(result.inside && result.contrast >= 4.5, path + ' ' + JSON.stringify(result));
  }
});

test('the selected sidebar page is readable in every theme, light and dark', { timeout: 150_000 }, async t => {
  const { app, page, call, url } = await shell(t);
  const tab = await page('/app-admin?app=' + app.slug + '&section=database');
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  const unreadable = [];
  for (const theme of ['classic', 'mono', 'glass', 'glide']) {
    for (const mode of ['light', 'dark']) {
      await look(tab, call, theme, mode);
      for (const [route, name] of [['/app-admin?app=' + app.slug + '&section=database', 'Database'], ['/settings', 'Settings']]) {
        await tab.goto(url + route);
        const row = nav.getByRole('link', { name, exact: true, current: 'page' });
        await row.waitFor(visible);
        await row.evaluate(el => Promise.allSettled(el.getAnimations().map(animation => animation.finished)));
        const ratio = await measure(row, el => {
          const { contrast, rgba, backdrop } = window.__jenziColour;
          return contrast(rgba(getComputedStyle(el).color), backdrop(el));
        });
        // Glass draws white on its orange fill by the owner's choice (glass/theme.css), so it keeps 3:1.
        if (!(ratio >= (theme === 'glass' ? 3 : 4.5))) unreadable.push(`${theme} ${mode} ${name} ${ratio.toFixed(2)}`);
      }
    }
  }
  assert.deepEqual(unreadable, []);
});

test('the plugin version label is readable in Classic light', { timeout: 120_000 }, async t => {
  const { page, call } = await shell(t);
  const tab = await page('/agent-plugins');
  await look(tab, call, 'classic', 'light');
  const version = tab.locator('.jini-agent-plugin-row-version').first();
  await version.waitFor(visible);
  const ratio = await measure(version, el => {
    const { contrast, rgba, backdrop } = window.__jenziColour;
    return contrast(rgba(getComputedStyle(el).color), backdrop(el));
  });
  assert.ok(ratio >= 4.5, 'Version label contrast ' + ratio.toFixed(2));
});

test('Classic dark renders readable headings and selected Workspace, Sidebar and App admin labels', { timeout: 120_000 }, async t => {
  const { app, page, call, url } = await shell(t);
  const tab = await page('/workspace?app=' + app.slug);
  await look(tab, call, 'classic', 'dark');
  const nav = tab.getByRole('navigation', { name: 'Jenzi navigation' });
  const selected = [
    tab.getByRole('tablist', { name: 'Workbench views' }).getByRole('tab', { selected: true }),
    nav.getByRole('tablist', { name: 'Sidebar sections' }).getByRole('tab', { selected: true }),
  ];
  const verify = async label => {
    await label.waitFor(visible);
    const result = await measure(label, el => {
      const { contrast, rgba, backdrop } = window.__jenziColour;
      const style = getComputedStyle(el);
      return { copy: el.textContent, scheme: style.colorScheme, contrast: contrast(rgba(style.color), backdrop(el)) };
    });
    assert.ok(result.contrast >= 4.5 && result.scheme.includes('dark'), JSON.stringify(result));
  };
  for (const label of selected) await verify(label);
  await tab.goto(url + '/app-admin?app=' + app.slug + '&section=database');
  await verify(nav.getByRole('link', { name: 'Database', exact: true, current: 'page' }));
  for (const route of ['/settings', '/secrets', '/plugins', '/appearance', '/trash', '/app-admin?app=' + app.slug + '&section=people']) {
    await tab.goto(url + route, { waitUntil: 'domcontentloaded' });
    await verify(tab.getByRole('main').getByRole('heading', { level: 1 }).first());
  }
});

test('a pointer release outside the page clears the sidebar drag overlay', { timeout: 90_000 }, async t => {
  const { page } = await shell(t);
  const tab = await page('/settings');
  const row = tab.getByRole('navigation', { name: 'Jenzi navigation' }).getByRole('link', { name: 'Apps', exact: true });
  await row.waitFor(visible);
  const { x, y, width, height } = await row.boundingBox();
  await tab.mouse.move(x + width / 2, y + height / 2);
  await tab.mouse.down();
  try {
    await tab.mouse.move(x + width / 2 + 15, y + height / 2 + 12, { steps: 8 });
    const overlay = tab.locator('.jini-sortable-overlay');
    await overlay.waitFor(visible);
    await tab.mouse.move(-20, y + height / 2, { steps: 8 });
    await tab.mouse.up();
    await overlay.waitFor({ state: 'detached', timeout: 5_000 });
    assert.equal(await tab.locator('.jini-sortable[data-dragging]').count(), 0);
  } finally {
    await tab.mouse.up();
  }
});

test('Classic dark keeps the missing-CLI alert and its recovery control dark', { timeout: 90_000 }, async t => {
  const { call, page } = await shell(t);
  await call('appearance.set', { theme: 'classic', mode: 'dark' });
  const tab = await page('/');
  await tab.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
    ? route.fulfill({ json: [] }) : route.fallback());
  await tab.goto(new URL('/chat', tab.url()).href);
  const chat = tab.getByRole('region', { name: 'Chat', exact: true });
  const alert = chat.getByRole('alert').filter({ hasText: 'No usable CLI is selected.' });
  await alert.waitFor(visible);
  const choose = alert.getByRole('button', { name: 'Select an agent', exact: true });
  for (const control of [alert, choose]) {
    const colour = await measure(control, element => {
      const { contrast, backdrop, rgba } = window.__jenziColour;
      const fill = backdrop(element);
      return { brightness: Math.max(...fill.slice(0, 3)), contrast: contrast(rgba(getComputedStyle(element).color), fill) };
    });
    assert.ok(colour.brightness < 160 && colour.contrast >= 4.5, JSON.stringify(colour));
  }
  await choose.click();
  await tab.locator('.jini-runtime-popover').waitFor(visible);
});
