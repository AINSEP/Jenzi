import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

test('board layout and partial screen updates persist', { timeout: 230_000 }, async t => {
  const { url, call, page, send } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Design fixture', platform: 'react' });
  const route = '/workspace?app=' + id;
  const caller = await page(route);
  const other = await page(route);
  caller.on('pageerror', error => t.diagnostic(String(error)));
  caller.on('console', msg => { if (msg.type() === 'error') t.diagnostic(msg.text()); });
  async function tool(toolId, input, read = false) {
    const { results: [result], events } = await send(caller, [{ toolId, input, read }]);
    return [toolOutput(result, toolId), events];
  }
  const [board] = await tool('design.board.create', { title: 'Launch designs' });
  const boardId = board.id;
  const html = '<style>h1 { color: teal }</style><h1>Phone original</h1>';
  const [phone] = await tool('design.screen.add', { boardId, title: 'Phone draft', frame: 'phone', x: 25, y: 40, html });
  const [desktop] = await tool('design.screen.add', { boardId, title: 'Desktop', frame: 'desktop', x: 500, y: 60, html: '<h1>Desktop original</h1>' });
  const [moved] = await tool('design.screen.update', { boardId, screenId: phone.id, revision: phone.revision, x: 80, y: 125 });
  const [renamed] = await tool('design.screen.update', { boardId, screenId: phone.id, revision: moved.revision, title: 'Phone revised' });
  assert.equal(renamed.html, html);
  const [opened] = await tool('design.board.open', { boardId }, true);
  const designRoute = '/design?app=' + id + '&board=' + boardId;
  assert.equal(opened.route, designRoute);
  const [, events] = await tool('apps.open', { appId: id, tab: 'Design', boardId });
  assert.deepEqual(events.filter(row => row.kind === 'window').map(row => row.data), [{ type: 'navigate', route: designRoute, actor: 'agent' }]);
  await caller.waitForURL(url + designRoute);
  assert.equal(other.url(), url + route);
  await caller.reload();
  try {
    await caller.frameLocator('iframe[title="Phone revised"]').getByRole('heading', { name: 'Phone original' }).waitFor({ timeout: 20_000 });
  } catch (error) {
    t.diagnostic(await caller.locator('body').innerText({ timeout: 4_000 }));
    throw error;
  }
  await caller.frameLocator('iframe[title="Desktop"]').getByRole('heading', { name: 'Desktop original' }).waitFor({ timeout: 20_000 });
  const persisted = await call('design.board.open', { id, boardId });
  assert.deepEqual(persisted.screens.map(({ id, x, y, title, html }) => ({ id, x, y, title, html })), [
    { id: phone.id, x: 80, y: 125, title: 'Phone revised', html },
    { id: desktop.id, x: 500, y: 60, title: 'Desktop', html: '<h1>Desktop original</h1>' },
  ]);
});
