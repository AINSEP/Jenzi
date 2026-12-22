import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/sample-designs');
const directions = [
  ['Editorial Mono', 'editorial-mono', ['Onboarding', 'Home feed', 'Article', 'Saved']],
  ['Quiet Luxury', 'quiet-luxury', ['Boutique home', 'Product detail', 'Bag', 'Order confirmation']],
  ['Technical Mono', 'technical-mono', ['Dashboard', 'Transactions', 'Card detail', 'Settings']],
];

test('Design adds an editable sample board with twelve rendered mobile screens in three directions', { timeout: 150_000 }, async t => {
  const { call, page, turn } = await actionFixture(t, { scratchRoot, sandbox: true });
  const { id } = await call('apps.create', { name: 'Sample design fixture', platform: 'react' });
  // The board and the isolated captures share the fixture's origin-bound launcher session.
  const tab = await page('/design?app=' + id, { waitUntil: 'commit' });
  const errors = [];
  function watch(page) {
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    // A bare "Failed to load resource: 400" does not say which tool refused, so name it and its error.
    page.on('response', async response => {
      if (response.status() < 400 || !response.url().endsWith('/api/tools/call')) return;
      const tool = response.request().postDataJSON()?.tool;
      const reason = await response.json().then(body => body.error, () => 'unreadable body');
      errors.push(`${tool} answered ${response.status()}: ${reason}`);
    });
  }
  watch(tab);
  const fonts = [];
  tab.on('response', response => {
    if (/excalidraw.*\/fonts\//.test(response.url())) fonts.push([new URL(response.url()).origin, response.headers()['content-type']]);
  });
  // Keep the optional stylesheet offline. Other failures, including every shell 400, still fail the case.
  await tab.context().route(url => url.origin === 'https://fonts.googleapis.com' && url.pathname === '/css2',
    route => route.request().resourceType() === 'stylesheet'
      ? route.fulfill({ contentType: 'text/css', body: '' }) : route.fallback());
  await tab.setViewportSize({ width: 1840, height: 2180 });
  await tab.getByRole('heading', { name: 'Design', exact: true }).waitFor();
  // Excalidraw renders sketch labels to a canvas, not the DOM.
  await tab.evaluate(() => {
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    window.sampleCanvasText = new Set();
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      window.sampleCanvasText.add(text);
      return fillText.call(this, text, ...args);
    };
  });

  await tab.getByRole('button', { name: 'Add sample designs', exact: true }).click({ timeout: 8000 });
  await tab.getByRole('button', { name: 'Board: Samples: black and white', exact: true }).waitFor();
  const boardId = new URL(tab.url()).searchParams.get('board');
  assert.ok(boardId, 'The new board is opened');
  const board = await call('design.board.open', { id, boardId });
  assert.equal(board.title, 'Samples: black and white');
  assert.equal(board.screens.length, 12);
  assert.deepEqual(board.sketch.map(mark => [mark.kind, mark.text]), directions.map(([label]) => ['note', label]));
  assert.equal(new Set(board.screens.map(screen => screen.id)).size, 12);
  // The third row starts below the initial canvas viewport. Fit the mounted editor before checking every label.
  await tab.locator('.design-canvas').getByTestId('toolbar-selection').waitFor();
  await tab.getByRole('button', { name: 'Fit board' }).click();
  await tab.waitForFunction(labels => labels.every(label => window.sampleCanvasText.has(label)), directions.map(([label]) => label));
  assert.ok(fonts.length, 'The board labels load the drawing font');
  assert.deepEqual(fonts.filter(([origin, type]) => origin !== new URL(tab.url()).origin || type !== 'font/woff2'), [],
    'Jenzi serves the drawing fonts itself');

  const evidence = join(scratchRoot, 'evidence');
  await mkdir(evidence, { recursive: true });
  const capture = await tab.context().newPage();
  await capture.setViewportSize({ width: 390, height: 844 });
  watch(capture);
  for (const [label, slug, titles] of directions) {
    const mark = board.sketch.find(mark => mark.text === label);
    const row = board.screens.filter(({ title }) => titles.includes(title)).sort((a, b) => a.x - b.x);
    assert.deepEqual(row.map(({ title }) => title), titles);
    for (const [index, screen] of row.entries()) {
      assert.equal(screen.frame, 'phone');
      assert.equal(screen.contentHeight, 844);
      assert.equal(screen.y, row[0].y);
      assert.ok(mark.y < screen.y && screen.y - mark.y < 100, 'Label sits above its row');
      if (index) assert.ok(screen.x >= row[index - 1].x + 390, 'Phone frames do not overlap');
      const iframe = tab.locator('iframe[title="' + screen.title + '"]');
      const content = iframe.contentFrame();
      await content.getByRole('heading', { level: 1 }).waitFor();
      assert.equal(await iframe.getAttribute('width'), '390');
      const iframeHeight = await iframe.getAttribute('height');
      if (iframeHeight !== '844') t.diagnostic(JSON.stringify(await content.locator('body').evaluate(body =>
        [...body.querySelectorAll('body > *, main > *')].map(element => [element.tagName, element.getAttribute('class'),
          Math.round(element.getBoundingClientRect().height), Math.round(element.getBoundingClientRect().top)]))));
      assert.equal(iframeHeight, '844', screen.title);
      const audit = await content.locator('body').evaluate(body => {
        const doc = body.ownerDocument;
        const luminance = color => {
          const channels = color.match(/[\d.]+/g).slice(0, 3).map(n => +n / 255)
            .map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
          return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
        };
        const lowContrast = [...body.querySelectorAll('*')].flatMap(element => {
          if (!(element instanceof HTMLElement) || !element.getClientRects().length ||
            ![...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim())) return [];
          const style = getComputedStyle(element);
          let surface = element;
          while (surface && getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement;
          const colors = [style.color, surface ? getComputedStyle(surface).backgroundColor : 'rgb(255, 255, 255)'];
          const values = colors.map(luminance);
          const ratio = (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
          // Require the normal-text threshold even for large headlines.
          return ratio >= 4.5 ? [] : [[element.textContent.trim(), ratio]];
        });
        return { width: doc.documentElement.scrollWidth, height: doc.documentElement.scrollHeight,
          lang: doc.documentElement.lang, status: !!body.querySelector('.status svg'), indicator: !!body.querySelector('.home-indicator'), lowContrast };
      });
      assert.deepEqual(audit, { width: 390, height: 844, lang: 'en', status: true, indicator: true, lowContrast: [] }, screen.title);
      if (screen.title === 'Dashboard') await content.getByRole('img', { name: /balance.*november/i }).waitFor();

      // Use the exact rendered srcdoc, with the same sandbox, at native size
      // so the evidence is independent of the Excalidraw viewport zoom.
      const srcdoc = await iframe.getAttribute('srcdoc');
      await capture.setContent('<style>body{margin:0}iframe{display:block;border:0}</style>');
      await capture.evaluate(srcdoc => {
        const iframe = document.createElement('iframe');
        iframe.setAttribute('sandbox', '');
        iframe.width = '390';
        iframe.height = '844';
        iframe.srcdoc = srcdoc;
        document.body.append(iframe);
      }, srcdoc);
      await capture.frameLocator('iframe').getByRole('heading', { level: 1 }).waitFor();
      await capture.screenshot({ path: join(evidence, slug + '-' + screen.title.toLowerCase().replaceAll(' ', '-') + '.png'), animations: 'disabled', scale: 'css' });
    }
  }
  await tab.locator('.design-canvas').screenshot({ path: join(evidence, 'whole-board.png'), animations: 'disabled', scale: 'css' });
  assert.deepEqual(errors, [], 'The Design board and all twelve rendered screens have no browser errors');

  // Verify the agent can create a fresh copy without navigating or editing
  // the original, and that an owner can edit the copy from the inspector.
  await tab.getByRole('button', { name: 'Add sample designs', exact: true }).waitFor();
  const { results: [result] } = await turn([{ toolId: 'design.board.add_sample', input: {} }], id);
  const copy = toolOutput(result, 'design.board.add_sample');
  assert.notEqual(copy.id, boardId);
  assert.equal(copy.route, '/design?app=' + id + '&board=' + copy.id);
  assert.equal(new URL(tab.url()).searchParams.get('board'), boardId);
  const cloned = await call('design.board.open', { id, boardId: copy.id });
  assert.deepEqual(cloned.screens.map(({ title, html }) => [title, html]), board.screens.map(({ title, html }) => [title, html]));
  assert.ok(cloned.screens.every(screen => !board.screens.some(original => screen.id === original.id)));
  await tab.getByRole('button', { name: 'Board: Samples: black and white', exact: true }).click();
  await tab.getByRole('list', { name: 'Design boards' }).locator(`a[href="${copy.route}"]`).click({ timeout: 8000 });
  await tab.waitForURL('**' + copy.route);
  const inspector = tab.getByRole('complementary', { name: 'Design controls' });
  await inspector.getByLabel('Title', { exact: true }).first().fill('Onboarding edited');
  await inspector.getByRole('button', { name: 'Save screen', exact: true }).click();
  await tab.frameLocator('iframe[title="Onboarding edited"]').getByRole('heading', { level: 1 }).waitFor();
  assert.equal((await call('design.board.open', { id, boardId })).screens[0].title, 'Onboarding');
  proveTool(t, 'design.board.add_sample', 'workspace');

  // At a phone-width viewport, controls can wrap without clipping the title or the menu.
  await tab.setViewportSize({ width: 390, height: 844 });
  const switcher = tab.getByRole('button', { name: 'Board: Samples: black and white', exact: true });
  const title = switcher.getByText('Samples: black and white', { exact: true });
  assert.ok(await title.evaluate(node => node.scrollWidth <= node.clientWidth));
  await switcher.click();
  const menu = tab.getByRole('list', { name: 'Design boards' });
  const bounds = await menu.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390, 'Board choices must stay in the viewport');
  await menu.locator(`a[href="/design?app=${id}&board=${boardId}"]`).click();
  await tab.waitForURL('**/design?app=' + id + '&board=' + boardId);
});

test('an unavailable folder chooser is a successful capability probe and still refuses picking', async t => {
  const { call, request } = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions: {
    folderPicker: { available: false, pick: async () => assert.fail('No native picker is installed') },
  } });
  assert.deepEqual(await call('folders.probe', {}), { available: false });
  assert.equal((await request('folders.pick', {})).status, 400);
});
