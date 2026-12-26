import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const evidence = process.env.JENZI_UI_POLISH_STATE;
const capture = async (tab, name) => {
  if (scratchRoot && evidence) await tab.screenshot({ path: join(scratchRoot, `${evidence}-${name}.png`) });
};

test('Design reopens the last viewed board for the app when entered from the sidebar', { timeout: 120_000 }, async t => {
  const { call, page } = await actionFixture(t, { scratchRoot });
  const { id } = await call('apps.create', { name: 'Board memory fixture', platform: 'react' });
  const createBoard = (appId, title) => call('design.board.create', { id: appId, title });
  const addScreen = (appId, boardId, title, x = 0) => call('design.screen.add', {
    id: appId, boardId, title, frame: 'phone', x, html: `<h1>${title}</h1>`,
  });
  const boardA = await createBoard(id, 'Board A');
  await addScreen(id, boardA.id, 'Screen on Board A');
  const sampleTitle = 'Samples: black and white';
  const boardB = await call('design.board.add_sample', { id });

  const design = '/design?app=' + id;
  const tab = await page(design + '&board=' + boardB.id);
  const screen = (tab, title) => tab.locator('.design-canvas').frameLocator(`iframe[title="${title}"]`)
    .getByRole('heading', { name: title, exact: true });
  const visible = { state: 'visible', timeout: 12_000 };
  const boardBScreen = tab.locator('.design-canvas').frameLocator('iframe[title="Onboarding"]').getByRole('heading', { level: 1 });
  await boardBScreen.waitFor(visible);
  // Make A the newer board so picking the newest cannot pass the memory assertion.
  await addScreen(id, boardA.id, 'Newer screen on Board A', 440);

  await tab.getByRole('link', { name: 'Build', exact: true }).click();
  await tab.waitForURL(url => url.pathname === '/workspace', { timeout: 12_000 });
  const designLink = tab.getByRole('link', { name: 'Design canvas', exact: true });
  const target = new URL(await designLink.getAttribute('href'), tab.url());
  assert.equal(target.pathname, '/design');
  assert.equal(target.searchParams.has('board'), false);
  await designLink.click();
  try {
    await boardBScreen.waitFor(visible);
  } catch (error) {
    t.diagnostic(`Returned to ${tab.url()}. Design page text: ${await tab.locator('.design-page').innerText()}`);
    throw error;
  }

  // actionFixture opens a separate browser context, with no shared local storage.
  const freshTab = await page(design);
  await freshTab.locator('.design-canvas').frameLocator('iframe[title="Onboarding"]').getByRole('heading', { level: 1 }).waitFor(visible);
  assert.equal(new URL(freshTab.url()).searchParams.get('board'), boardB.id);

  await capture(freshTab, 'design-toolbar');
  assert.equal(await freshTab.getByLabel('Board name', { exact: true }).isVisible(), false,
    'The board name field must stay hidden until New board is pressed');
  const menu = freshTab.getByRole('listbox');
  assert.equal(await menu.isVisible(), false, 'The board menu stays closed until the switcher is used');
  const boardPicker = freshTab.getByRole('combobox', { name: 'Board: ' + sampleTitle, exact: true });
  const newBoard = freshTab.getByRole('button', { name: 'New board', exact: true });
  const sampleButton = freshTab.getByRole('button', { name: 'Add sample designs', exact: true });
  assert.equal(await freshTab.getByRole('combobox', { name: 'App', exact: true }).count(), 0, 'The sidebar alone picks the app');
  assert.ok(await freshTab.getByRole('combobox', { name: 'Switch app', exact: true }).isVisible());
  const controls = [boardPicker, newBoard, sampleButton];
  const centers = await Promise.all(controls.map(async control => {
    const { y, height } = await control.boundingBox();
    return y + height / 2;
  }));
  assert.ok(Math.max(...centers) - Math.min(...centers) <= 1, 'The toolbar controls share a single row');
  assert.equal(await boardPicker.getByText(sampleTitle, { exact: true }).evaluate(element =>
    element.scrollWidth <= element.clientWidth), true, 'The full sample board name fits in the closed switcher');
  await boardPicker.press('Enter');
  await menu.waitFor(visible);
  const optionA = menu.getByRole('option', { name: /^Board A/ });
  await optionA.getByText(/^2 screens · Updated /).waitFor(visible);
  const current = menu.getByRole('option', { name: new RegExp('^' + sampleTitle) });
  assert.equal(await current.getAttribute('aria-selected'), 'true');
  assert.equal(await current.getByText(/^12 screens · Updated /).isVisible(), true);
  const [control, panel] = await Promise.all([boardPicker.boundingBox(), freshTab.locator('.jini-ui-select-panel').boundingBox()]);
  assert.ok(Math.abs(control.x - panel.x) <= 1 && Math.abs(control.width - panel.width) <= 1, 'The menu lines up with the switcher');
  await capture(freshTab, 'design-switcher');
  await optionA.click();
  assert.equal(await menu.isVisible(), false);
  await screen(freshTab, 'Screen on Board A').waitFor(visible);

  await newBoard.click();
  const name = freshTab.getByRole('textbox', { name: 'Board name', exact: true });
  await name.waitFor(visible);
  await capture(freshTab, 'design-new-board');
  await name.fill('Created from the toolbar');
  await name.press('Enter');
  await freshTab.getByRole('heading', { name: 'Created from the toolbar', exact: true }).waitFor(visible);
  assert.equal(await name.isVisible(), false);
  assert.equal((await call('design.board.list', { id })).filter(board => board.title === 'Created from the toolbar').length, 1);

  const { id: other } = await call('apps.create', { name: 'No board history fixture', platform: 'react' });
  const otherDesign = '/design?app=' + other;
  const empty = await page(otherDesign);
  await empty.getByRole('heading', { name: 'No boards yet' }).waitFor(visible);
  await empty.getByRole('button', { name: 'New board', exact: true }).waitFor(visible);
  await empty.getByRole('button', { name: 'Add sample designs', exact: true }).waitFor(visible);
  await empty.getByRole('button', { name: 'New board', exact: true }).click();
  const emptyName = empty.getByRole('textbox', { name: 'Board name', exact: true });
  await emptyName.waitFor(visible);
  await emptyName.press('Escape');
  await emptyName.waitFor({ state: 'hidden' });
  await empty.close();

  const updated = await createBoard(other, 'Updated first board');
  const newer = await createBoard(other, 'More recently created board');
  await addScreen(other, newer.id, 'Screen on the newer board');
  await addScreen(other, updated.id, 'Most recently updated screen');
  const fallback = await page(otherDesign);
  await screen(fallback, 'Most recently updated screen').waitFor(visible);
  assert.equal(new URL(fallback.url()).searchParams.get('board'), updated.id);
});
