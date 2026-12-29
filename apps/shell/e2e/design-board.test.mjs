import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { followAppLink } from './fixtures/app-link.mjs';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

test('the configured tool-call budget accepts a full-size Canvas screen', async t => {
  const { call } = await actionFixture(t, { shellOptions: { toolCallJsonMaxBytes: 1_100_000 } });
  const { id } = await call('apps.create', { name: 'Large design fixture', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Large board' });
  const html = '<!--' + 'x'.repeat(999_993) + '-->';
  const screen = await call('design.screen.add', { id, boardId, title: 'Large screen', frame: 'phone', html });
  assert.equal(screen.html, html);
});

test('board layout and partial screen updates persist', { timeout: 230_000 }, async t => {
  const { url, call, page, send } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Design fixture', platform: 'react' });
  const route = '/workspace?app=' + id;
  const caller = await page(route);
  const other = await page(route);
  caller.on('pageerror', error => t.diagnostic(String(error)));
  const consoleErrors = [];
  caller.on('console', msg => { if (msg.type() === 'error') { t.diagnostic(msg.text()); consoleErrors.push(msg.text()); } });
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
  assert.equal(opened.title, 'Launch designs');
  assert.equal(opened.screens.find(screen => screen.id === phone.id).revision, renamed.revision);
  const [, events] = await tool('apps.open', { appId: id, tab: 'Design', boardId });
  assert.equal(events.filter(row => row.kind === 'window').length, 1);
  await followAppLink(caller, events, url + route, designRoute);
  assert.equal(other.url(), url + route);
  await caller.reload();
  try {
    await caller.frameLocator('iframe[title="Phone revised"]').getByRole('heading', { name: 'Phone original' }).waitFor({ timeout: 20_000 });
  } catch (error) {
    t.diagnostic(await caller.locator('body').innerText({ timeout: 4_000 }));
    throw error;
  }
  await caller.frameLocator('iframe[title="Desktop"]').getByRole('heading', { name: 'Desktop original' }).waitFor({ timeout: 20_000 });
  assert.equal(await caller.getByText('This Jenzi page could not open').count(), 0);
  assert.deepEqual(consoleErrors.filter(text => /Invalid hook call/.test(text)), []);
  const persisted = await call('design.board.open', { id, boardId });
  assert.deepEqual(persisted.screens.map(({ id, x, y, title, html }) => ({ id, x, y, title, html })), [
    { id: phone.id, x: 80, y: 125, title: 'Phone revised', html },
    { id: desktop.id, x: 500, y: 60, title: 'Desktop', html: '<h1>Desktop original</h1>' },
  ]);
  for (const name of ['design.board.create', 'design.screen.add', 'design.screen.update', 'design.board.open']) {
    proveTool(t, name, 'workspace');
  }
});

test('agent arranges a note, duplicates, removes and restores a screen, then trashes its board', { timeout: 120_000 }, async t => {
  const { call, turn } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, selectFixtureModel: true });
  const { id } = await call('apps.create', { name: 'Design operations', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Mood board' });
  const source = await call('design.screen.add', { id, boardId, title: 'Hero', frame: 'phone', html: '<main>Hero</main>' });
  const open = () => call('design.board.open', { id, boardId });
  const invoke = async (toolId, input, read = false) => toolOutput((await turn([{ toolId, input, read }], id)).results[0], toolId);
  const boards = await invoke('design.board.list', {}, true);
  assert.deepEqual(boards.map(board => [board.id, board.title]), [[boardId, 'Mood board']]);
  proveTool(t, 'design.board.list', 'workspace');

  const mark = await invoke('design.sketch.add', { boardId, kind: 'note', text: 'More contrast', x: 10, y: 20 });
  assert.equal((await open()).sketch.find(item => item.id === mark.id).text, 'More contrast');
  proveTool(t, 'design.sketch.add', 'workspace');
  const moved = await invoke('design.board.arrange', { boardId, items: [{ id: mark.id, x: 125, y: 345 }] });
  assert.deepEqual(moved.moved, [mark.id]);
  assert.deepEqual((await open()).sketch.map(({ id, x, y }) => [id, x, y]), [[mark.id, 125, 345]]);
  proveTool(t, 'design.board.arrange', 'workspace');

  const target = screen => ({ boardId, screenId: screen.id, revision: screen.revision });
  const copy = await invoke('design.screen.duplicate', target(source));
  assert.notEqual(copy.id, source.id);
  assert.equal(copy.title, 'Hero (copy)');
  assert.equal((await open()).screens.find(screen => screen.id === copy.id).html, source.html);
  proveTool(t, 'design.screen.duplicate', 'workspace');
  // A removal shows the owner a card first; a denied card leaves the item where it was.
  const remove = async (toolId, input, answer, names) => {
    const result = await turn([{ toolId, input }], id, { onApproval: card => {
      assert.match(JSON.stringify(card), names);
      return answer;
    } });
    assert.equal(result.approvals, 1, toolId + ' removed without asking the owner');
    return result.results[0];
  };
  await remove('design.screen.remove', target(copy), 'deny', /Hero \(copy\)/);
  assert.deepEqual((await open()).screens.map(screen => screen.id), [source.id, copy.id]);
  assert.equal(toolOutput(await remove('design.screen.remove', target(copy), 'approve', /Hero \(copy\)/), 'design.screen.remove').id, copy.id);
  const removed = await open();
  assert.deepEqual(removed.screens.map(screen => screen.id), [source.id]);
  proveTool(t, 'design.screen.remove', 'workspace');
  const undo = await invoke('design.undo_turn', { boardId, turnId: removed.turns[0].turnId });
  assert.deepEqual(undo.conflicts, []);
  const restored = await open();
  assert.equal(undo.revision, restored.revision);
  assert.deepEqual(restored.screens.map(screen => screen.id), [source.id, copy.id]);
  proveTool(t, 'design.undo_turn', 'workspace');
  await remove('design.board.remove', { boardId }, 'deny', /Mood board/);
  assert.equal((await call('design.board.list', { id })).length, 1);
  toolOutput(await remove('design.board.remove', { boardId }, 'approve', /Mood board/), 'design.board.remove');
  assert.deepEqual(await call('design.board.list', { id }), []);
  assert.ok((await call('trash.list', {})).items.some(item => item.entityType === 'Design board' && item.entityId === boardId));
  proveTool(t, 'design.board.remove', 'workspace');
});

test('overlapping copies of a Design screen have distinct saved titles', { timeout: 75_000 }, async t => {
  const { call } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Design copy titles', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Copy board' });
  const source = await call('design.screen.add', { id, boardId, title: 'Hero', frame: 'phone', html: '<h1>Hero</h1>' });
  const input = { id, boardId, screenId: source.id, revision: source.revision };
  const copies = await Promise.all([call('design.screen.duplicate', input), call('design.screen.duplicate', input)]);
  assert.deepEqual(copies.map(copy => copy.title).sort(), ['Hero (copy 2)', 'Hero (copy)']);
  const saved = await call('design.board.open', { id, boardId });
  assert.deepEqual(saved.screens.map(screen => screen.title).sort(), ['Hero', 'Hero (copy 2)', 'Hero (copy)']);
});

test('a Design screen uses a saved app picture without fetching it from the iframe', { timeout: 100_000 }, async t => {
  const { call, page } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Design picture fixture', platform: 'react' });
  const { revision } = await call('workspace.read_source', { id });
  const name = 'assets/picture.png';
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSwQAAAAASUVORK5CYII=';
  await call('workspace.write_files', { id, revision, assets: { [name]: png }, files: {
    'web/src/App.jsx': 'export default function App() { return <main>Picture fixture</main>; }',
  } });
  const { id: boardId } = await call('design.board.create', { id, title: 'Pictures' });
  const title = 'Picture screen';
  const html = '<img alt="App picture" src="' + name + '"><img alt="Remote picture" src="https://example.invalid/picture.png">';
  const screen = await call('design.screen.add', { id, boardId, title, frame: 'phone', html });
  const dataUrl = 'data:image/png;base64,' + png;
  assert.ok(screen.html.includes(dataUrl), 'The saved app picture was not embedded');

  const tab = await page('/design?app=' + id + '&board=' + boardId);
  const frame = tab.frameLocator(`iframe[title="${title}"]`);
  const picture = frame.getByRole('img', { name: 'App picture' });
  await picture.waitFor();
  assert.equal(await picture.getAttribute('src'), dataUrl);
  assert.equal(await picture.evaluate(async img => { await img.decode(); return img.naturalWidth; }), 1);
  assert.equal(await frame.getByRole('img', { name: 'Remote picture' }).getAttribute('src'), null);
  const response = await call('design.screen.update', { id, boardId, screenId: screen.id, revision: screen.revision, html });
  assert.ok(response.html.includes(dataUrl));
});
