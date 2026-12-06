import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('Design reopens the last viewed board for the app when entered from the sidebar', { timeout: 120_000 }, async t => {
  const { call, page } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await call('apps.create', { name: 'Board memory fixture', platform: 'react' });
  const createBoard = (appId, title) => call('design.board.create', { id: appId, title });
  const addScreen = (appId, boardId, title, x = 0) => call('design.screen.add', {
    id: appId, boardId, title, frame: 'phone', x, html: `<h1>${title}</h1>`,
  });
  const boardA = await createBoard(id, 'Board A');
  await addScreen(id, boardA.id, 'Screen on Board A');
  const boardB = await createBoard(id, 'Board B');
  await addScreen(id, boardB.id, 'Screen on Board B');

  const design = '/design?app=' + id;
  const tab = await page(design + '&board=' + boardB.id);
  const screen = (tab, title) => tab.locator('.design-canvas').frameLocator(`iframe[title="${title}"]`)
    .getByRole('heading', { name: title, exact: true });
  const visible = { state: 'visible', timeout: 12_000 };
  const boardBScreen = screen(tab, 'Screen on Board B');
  await boardBScreen.waitFor(visible);
  // Make A the newer board so picking the newest cannot pass the memory assertion.
  await addScreen(id, boardA.id, 'Newer screen on Board A', 440);

  await tab.getByRole('link', { name: 'Workspace', exact: true }).click();
  await tab.waitForURL(url => url.pathname === '/workspace', { timeout: 12_000 });
  const designLink = tab.getByRole('link', { name: 'Design', exact: true });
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
  await screen(freshTab, 'Screen on Board B').waitFor(visible);
  assert.equal(new URL(freshTab.url()).searchParams.get('board'), boardB.id);

  const cards = freshTab.getByRole('list', { name: 'Design boards' });
  const cardA = cards.getByRole('listitem').filter({ hasText: 'Board A' });
  await cardA.getByText('2 screens', { exact: true }).waitFor(visible);
  assert.ok(Number.isFinite(Date.parse(await cardA.locator('time').getAttribute('datetime'))));
  await cardA.getByRole('link', { name: /Board A/ }).click();
  await screen(freshTab, 'Screen on Board A').waitFor(visible);

  const { id: other } = await call('apps.create', { name: 'No board history fixture', platform: 'react' });
  const otherDesign = '/design?app=' + other;
  const empty = await page(otherDesign);
  await empty.getByRole('heading', { name: 'No boards yet' }).waitFor(visible);
  await empty.getByRole('button', { name: 'New board', exact: true }).waitFor(visible);
  await empty.getByRole('button', { name: 'Add sample designs', exact: true }).waitFor(visible);
  await empty.close();

  const updated = await createBoard(other, 'Updated first board');
  const newer = await createBoard(other, 'More recently created board');
  await addScreen(other, newer.id, 'Screen on the newer board');
  await addScreen(other, updated.id, 'Most recently updated screen');
  const fallback = await page(otherDesign);
  await screen(fallback, 'Most recently updated screen').waitFor(visible);
  assert.equal(new URL(fallback.url()).searchParams.get('board'), updated.id);
});
