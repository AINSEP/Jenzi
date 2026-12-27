import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

const phoneWidth = 390;

async function openBoard(t, screens) {
  const fixture = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { call, page } = fixture;
  const { id } = await call('apps.create', { name: 'Editable board', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Editable board' });
  const added = [];
  for (const [title, x, y] of screens) {
    added.push(await call('design.screen.add', { id, boardId, title, frame: 'phone', x, y, html: '<h1>' + title + '</h1>' }));
  }
  const tab = await page('/design?app=' + id + '&board=' + boardId);
  const errors = [];
  tab.on('pageerror', error => errors.push(error.message));
  for (const [title] of screens) {
    await tab.frameLocator(`iframe[title="${title}"]`).getByRole('heading', { name: title }).waitFor({ timeout: 30_000 });
  }
  // Opening measures each screen. Edit once those saves have landed and the page has polled them.
  let revision = -1;
  for (let quiet = 0, attempt = 0; quiet < 4 && attempt < 80; attempt++) {
    const next = (await call('design.board.open', { id, boardId })).revision;
    quiet = next === revision ? quiet + 1 : 0;
    revision = next;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  await tab.waitForTimeout(1_800);
  return { ...fixture, id, boardId, added, tab, errors };
}

const card = (tab, title) => tab.locator('.design-canvas .design-screen').filter({ has: tab.locator(`iframe[title="${title}"]`) });
const box = async locator => {
  const bounds = await locator.boundingBox();
  assert.ok(bounds, 'The card is on screen');
  return bounds;
};

async function settledBoard(call, id, boardId, done) {
  let board;
  for (let attempt = 0; attempt < 60; attempt++) {
    board = await call('design.board.open', { id, boardId });
    if (done(board)) return board;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return board;
}

test('the Design board offers drawing tools and zoom controls', { timeout: 120_000 }, async t => {
  const { tab, call, id, boardId, errors } = await openBoard(t, [['Welcome', 0, 0], ['Sign in', 480, 0]]);
  const canvas = tab.locator('.design-canvas');
  for (const tool of ['selection', 'hand', 'rectangle', 'ellipse', 'arrow', 'text', 'freedraw', 'eraser']) {
    await canvas.getByTestId('toolbar-' + tool).waitFor({ timeout: 10_000 }).catch(() => assert.fail('The ' + tool + ' tool is missing'));
  }
  await canvas.getByTestId('button-undo').waitFor();
  await canvas.getByTestId('button-redo').waitFor();
  await canvas.getByRole('button', { name: 'Fit board', exact: true }).click();

  const hint = await box(canvas.locator('.HintViewer > span'));
  assert.ok(hint.y + hint.height <= (await box(canvas.locator('.App-toolbar').first())).y + 1, 'The canvas hint sits above the toolbar');
  assert.equal(await canvas.getByRole('button', { name: 'Zoom in', exact: true }).evaluate(el => getComputedStyle(el).backgroundColor),
    'rgb(255, 255, 255)', 'The zoom buttons are solid white');

  const fitted = (await box(card(tab, 'Welcome'))).width;
  const zoomIn = canvas.getByRole('button', { name: 'Zoom in', exact: true });
  await zoomIn.click();
  await zoomIn.click();
  await tab.waitForTimeout(300);
  const zoomed = (await box(card(tab, 'Welcome'))).width;
  assert.ok(zoomed > fitted * 1.1, 'Zoom in makes the screens larger: ' + JSON.stringify({ fitted, zoomed }));
  await canvas.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await tab.waitForTimeout(300);
  assert.ok((await box(card(tab, 'Welcome'))).width < zoomed, 'Zoom out makes them smaller');
  await canvas.getByRole('button', { name: 'Fit board', exact: true }).click();
  await tab.waitForTimeout(300);
  assert.ok(Math.abs((await box(card(tab, 'Welcome'))).width - fitted) < 2, 'Fit board returns to the fitted view');

  // A rectangle drawn beside the screens is saved with the board.
  const welcome = await box(card(tab, 'Welcome'));
  // The toolbar paints the icon over the radio. The label owns the visible click target.
  const rectangle = canvas.getByTestId('toolbar-rectangle');
  await canvas.locator('label').filter({ has: tab.getByTestId('toolbar-rectangle') }).click();
  assert.equal(await rectangle.isChecked(), true, 'The rectangle tool is selected');
  const at = { x: welcome.x + welcome.width / 2, y: welcome.y + welcome.height + 40 };
  await tab.mouse.move(at.x, at.y);
  await tab.mouse.down();
  await tab.mouse.move(at.x + 120, at.y + 60, { steps: 6 });
  await tab.mouse.up();
  const saved = await settledBoard(call, id, boardId, board => board.drawing?.some(element => element.type === 'rectangle'));
  assert.ok(saved.drawing?.some(element => element.type === 'rectangle'), 'The drawn rectangle is saved with the board');
  assert.deepEqual(saved.screens.map(({ x, y }) => [x, y]), [[0, 0], [480, 0]], 'Drawing does not move the screens');
  assert.deepEqual(errors, []);
});

test('dragging one screen saves only its position, and the move survives reload', { timeout: 150_000 }, async t => {
  const { tab, call, id, boardId, errors, added: [welcome, signIn] } = await openBoard(t, [['Welcome', 0, 0], ['Sign in', 480, 0]]);
  await tab.locator('.design-canvas').getByRole('button', { name: 'Fit board', exact: true }).click();
  await tab.waitForTimeout(300);
  await card(tab, 'Welcome').getByText('Static mockup', { exact: false }).waitFor();
  const before = { welcome: await box(card(tab, 'Welcome')), signIn: await box(card(tab, 'Sign in')) };
  const zoom = before.welcome.width / phoneWidth;
  const start = { x: before.welcome.x + before.welcome.width / 2, y: before.welcome.y + before.welcome.height / 2 };
  const drag = { x: 160, y: 90 };
  await tab.mouse.move(start.x, start.y);
  await tab.mouse.down();
  await tab.mouse.move(start.x + drag.x / 2, start.y + drag.y / 2, { steps: 6 });
  await tab.mouse.move(start.x + drag.x, start.y + drag.y, { steps: 6 });
  await tab.mouse.up();
  const after = { welcome: await box(card(tab, 'Welcome')), signIn: await box(card(tab, 'Sign in')) };
  assert.ok(Math.abs(after.welcome.x - before.welcome.x - drag.x) < 4 && Math.abs(after.welcome.y - before.welcome.y - drag.y) < 4,
    'The dragged screen follows the pointer: ' + JSON.stringify({ before: before.welcome, after: after.welcome }));
  assert.deepEqual(after.signIn, before.signIn, 'The other screen stays where it was');

  const saved = await settledBoard(call, id, boardId, board => board.screens.find(screen => screen.id === welcome.id)?.x !== 0);
  const moved = saved.screens.find(screen => screen.id === welcome.id);
  const still = saved.screens.find(screen => screen.id === signIn.id);
  assert.ok(moved, 'The moved screen keeps its ID');
  assert.ok(Math.abs(moved.x - drag.x / zoom) < 6 && Math.abs(moved.y - drag.y / zoom) < 6,
    'The new position is saved: ' + JSON.stringify({ x: moved.x, y: moved.y, expected: { x: drag.x / zoom, y: drag.y / zoom } }));
  assert.deepEqual({ x: still.x, y: still.y, revision: still.revision }, { x: 480, y: 0, revision: signIn.revision }, 'The other screen is unchanged');

  // The inspector shows the saved position of the dragged screen.
  const inspector = tab.getByRole('complementary', { name: 'Design controls' });
  assert.equal(await inspector.getByLabel('Selected screen').evaluate(select => getComputedStyle(select).appearance), 'base-select',
    'The dropdown opens the app’s own list, not the system’s popup');
  assert.match(await inspector.getByLabel('Selected screen').evaluate(select => getComputedStyle(select).backgroundImage), /^linear-gradient/,
    'The closed dropdown shows its chevron');
  await inspector.getByLabel('Selected screen').selectOption({ label: 'Welcome' });
  await tab.waitForFunction(x => [...document.querySelectorAll('.design-inspector input[name=x]')].some(input => Number(input.value) === x), moved.x);

  // The board does not keep saving once the move has landed.
  const settled = (await call('design.board.open', { id, boardId })).revision;
  await tab.waitForTimeout(2500);
  assert.equal((await call('design.board.open', { id, boardId })).revision, settled, 'An idle board makes no further saves');

  await tab.reload();
  await tab.frameLocator('iframe[title="Welcome"]').getByRole('heading', { name: 'Welcome' }).waitFor({ timeout: 30_000 });
  await tab.waitForTimeout(500);
  const reloaded = { welcome: await box(card(tab, 'Welcome')), signIn: await box(card(tab, 'Sign in')) };
  const reloadZoom = reloaded.welcome.width / phoneWidth;
  assert.ok(Math.abs((reloaded.welcome.x - reloaded.signIn.x) / reloadZoom - (moved.x - still.x)) < 6
    && Math.abs((reloaded.welcome.y - reloaded.signIn.y) / reloadZoom - (moved.y - still.y)) < 6,
  'The moved layout survives reload: ' + JSON.stringify(reloaded));
  assert.deepEqual(errors, []);
});

async function dragOnBoard(tab, x, y, dx, dy) {
  await tab.mouse.move(x, y);
  await tab.mouse.down();
  await tab.mouse.move(x + dx, y + dy, { steps: 8 });
  await tab.mouse.up();
}

test('two drawn elements move independently', { timeout: 120_000 }, async t => {
  const { call, id, boardId, tab, errors } = await openBoard(t, []);
  const canvas = tab.locator('.design-canvas .excalidraw');
  const tool = name => canvas.locator('label').filter({ has: tab.getByTestId('toolbar-' + name) });
  await tool('rectangle').waitFor();
  const { x, y, width, height } = await box(canvas);
  // Draw clear of the toolbar and the properties panel on the left.
  const firstX = x + width * 0.4;
  const secondX = x + width * 0.7;
  const drawY = y + height * 0.55;
  await tool('rectangle').click();
  assert.equal(await canvas.getByTestId('toolbar-rectangle').isChecked(), true, 'The rectangle tool is active for the first shape');
  await dragOnBoard(tab, firstX, drawY, 100, 60);
  // Wait for the first save to settle before the next gesture.
  const firstSave = await settledBoard(call, id, boardId, board => board.drawing?.length === 1);
  assert.equal(firstSave.drawing?.length, 1, 'The first shape was saved');
  await tool('rectangle').click();
  assert.equal(await canvas.getByTestId('toolbar-rectangle').isChecked(), true, 'The rectangle tool is active for the second shape');
  await dragOnBoard(tab, secondX, drawY, 100, 60);

  const before = await settledBoard(call, id, boardId, board => board.drawing?.length === 2);
  assert.equal(before.drawing?.length, 2, 'Both shapes were saved');
  const [first] = firstSave.drawing;
  const second = before.drawing.find(element => element.id !== first.id);
  assert.ok(second, 'The second shape has a different ID');
  // Start on the outline so selection works for a transparent shape.
  await tool('selection').click();
  await dragOnBoard(tab, firstX + 50, drawY, 42, 84);
  const after = await settledBoard(call, id, boardId, board => board.drawing?.find(element => element.id === first.id)?.y > first.y);
  const moved = after.drawing.find(element => element.id === first.id);
  assert.ok(moved.x > first.x && moved.y > first.y, 'The first shape moved');
  assert.deepEqual(after.drawing.find(element => element.id === second.id), second, 'The second shape stayed in place');
  assert.deepEqual(errors, []);
});

test('opening a board while its screens are measured does not report a conflict', { timeout: 120_000 }, async t => {
  // A first open saves the notes as drawing while each tall screen's measured height lands.
  // Those measurements are not the owner's edits, so no "board changed" notice may appear.
  const { call, page } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await call('apps.create', { name: 'Measured board', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Measured board' });
  const titles = ['Feed', 'Profile', 'Search', 'Inbox', 'Settings', 'Detail'];
  for (const [index, title] of titles.entries()) {
    await call('design.screen.add', { id, boardId, title, frame: 'phone', x: index * 480, y: 120,
      html: '<h1>' + title + '</h1>' + '<p>Row</p>'.repeat(60 + index * 10) });
  }
  await call('design.sketch.add', { id, boardId, kind: 'note', text: 'Main flow', x: 0, y: 0 });
  const tab = await page('/design?app=' + id + '&board=' + boardId);
  const notices = [];
  await tab.exposeFunction('reportNotice', text => notices.push(text));
  await tab.evaluate(() => {
    const seen = () => document.querySelectorAll('[role="status"]').forEach(node => window.reportNotice(node.textContent));
    new MutationObserver(seen).observe(document.body, { subtree: true, childList: true, characterData: true });
    seen();
  });
  const board = await settledBoard(call, id, boardId, row => row.screens.every(screen => screen.contentHeight > 844) &&
    (row.drawing ?? []).some(element => element.type === 'text'));
  assert.ok(board.screens.every(screen => screen.contentHeight > 844), 'Every tall screen was measured');
  assert.ok((board.drawing ?? []).some(element => element.type === 'text'), 'The note was saved as drawing');
  await tab.waitForTimeout(2_000);
  assert.deepEqual(notices.filter(text => /changed while you were editing|could not be saved/.test(text)), []);
  assert.equal(await tab.getByText(/changed while you were editing|could not be saved/).count(), 0);
});

test('a long note edited on the board keeps all its text', { timeout: 60_000 }, async t => {
  const { call } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await call('apps.create', { name: 'Long note', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Long note' });
  const mark = await call('design.sketch.add', { id, boardId, kind: 'note', text: 'Start', x: 0, y: 0 });
  const { revision } = await call('design.board.open', { id, boardId });
  const long = 'A long note. '.repeat(40);
  await call('design.board.layout', { id, boardId, expectedRevision: revision, items: [],
    drawing: [{ id: mark.id, type: 'text', version: 1, x: 0, y: 0, text: long, originalText: long }] });
  assert.equal((await call('design.board.open', { id, boardId })).sketch[0].text, long);
});

test('what the person is typing survives a change made elsewhere', { timeout: 150_000 }, async t => {
  const { call, tab, id, boardId, added } = await openBoard(t, [['Home', 0, 0]]);
  const chat = tab.getByRole('complementary', { name: 'Assistant' });
  if (await chat.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  const inspector = tab.getByRole('complementary', { name: 'Design controls' });
  await inspector.getByText('New screen', { exact: true }).click();
  const draft = inspector.locator('details', { has: tab.getByText('New screen', { exact: true }) });
  await draft.getByLabel('Title', { exact: true }).fill('Checkout draft');
  const selected = inspector.locator('details', { has: tab.getByText('Screens') }).getByLabel('Title', { exact: true });
  await selected.fill('My home');

  await call('design.screen.add', { id, boardId, title: 'Elsewhere', frame: 'phone', x: 900, y: 0, html: '<p>x</p>' });
  const current = (await call('design.board.open', { id, boardId })).screens.find(screen => screen.title === 'Home');
  await call('design.screen.update', { id, boardId, screenId: current.id, revision: current.revision, title: 'Start' });
  // The screen list is the proof that the page has read both changes.
  await inspector.locator('option', { hasText: 'Elsewhere' }).waitFor({ state: 'attached' });
  await inspector.locator('option', { hasText: 'Start' }).waitFor({ state: 'attached' });
  assert.equal(await draft.getByLabel('Title', { exact: true }).inputValue(), 'Checkout draft', 'The new screen draft was reset');
  assert.equal(await selected.inputValue(), 'My home', 'The unsaved title was replaced');
  await inspector.getByText('This screen changed while you were editing it.', { exact: false }).waitFor();
});

test('a failed background read does not replace the reason an action failed, and clears on recovery', { timeout: 150_000 }, async t => {
  const { tab } = await openBoard(t, [['Home', 0, 0]]);
  let failing = false;
  await tab.route('**/api/tools/call', route => {
    const { tool } = route.request().postDataJSON();
    if (tool === 'design.screen.duplicate') return route.fulfill({ status: 400, json: { error: 'This board already holds as many screens as it can.' } });
    return failing && tool === 'design.board.list' ? route.abort() : route.fallback();
  });
  const reason = tab.getByText('This board already holds as many screens as it can.', { exact: false });
  await tab.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await reason.waitFor();
  failing = true;
  const retry = tab.getByRole('main').getByRole('button', { name: 'Try again', exact: true });
  await retry.waitFor({ timeout: 10_000 });
  assert.equal(await reason.isVisible(), true, 'The specific reason was overwritten');
  failing = false;
  await retry.waitFor({ state: 'hidden', timeout: 10_000 });
  assert.equal(await reason.isVisible(), true);
});
