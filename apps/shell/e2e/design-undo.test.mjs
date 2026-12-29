import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

test('removing a screen and undoing an AI screen creation record restorable Trash items', { timeout: 60_000 }, async t => {
  const { call, turn } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Design Trash fixture', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Design Trash' });
  const input = { boardId, frame: 'phone', html: '<h1>Restore me</h1>' };
  const owner = await call('design.screen.add', { id, ...input, title: 'Owner screen' });
  const added = await turn([{ toolId: 'design.screen.add', input: { ...input, title: 'AI screen' } }], id);
  const agent = toolOutput(added.results[0], 'design.screen.add');
  const read = () => call('design.board.open', { id, boardId });
  await call('design.screen.remove', { id, boardId, screenId: owner.id, revision: owner.revision });
  await call('design.undo_turn', { id, boardId, turnId: (await read()).turns[0].turnId });
  assert.deepEqual((await read()).screens, []);
  const { items } = await call('trash.list', {});
  assert.deepEqual(items.map(({ entityType, entityId }) => [entityType, entityId]).sort(),
    [['Screen', owner.id], ['Screen', agent.id]].sort());
  assert.equal((await call('trash.restore', { items: items.map(({ entityId, entityType }) => ({ entityId, entityType })) })).restored, 2);
  assert.deepEqual((await read()).screens.map(screen => screen.id).sort(), [owner.id, agent.id].sort());
});

test('removing a screen and approving Design undo record restorable Trash items', { timeout: 60_000 }, async t => {
  const { call, turn } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Design Trash fixture', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Design Trash' });
  const input = { boardId, frame: 'phone', html: '<h1>Restore me</h1>' };
  const owner = await call('design.screen.add', { id, ...input, title: 'Owner screen' });
  const added = await turn([{ toolId: 'design.screen.add', input: { ...input, title: 'AI screen' } }], id);
  const agent = toolOutput(added.results[0], 'design.screen.add');
  const read = () => call('design.board.open', { id, boardId });
  await call('design.screen.remove', { id, boardId, screenId: owner.id, revision: owner.revision });
  const before = await read();
  const undo = { toolId: 'design.undo_turn', input: { boardId, turnId: before.turns[0].turnId } };
  const choices = ['deny', 'approve'];
  const { approvals, results: [denied, approved] } = await turn([undo, undo], id, {
    onApproval: async ({ html }) => {
      assert.match(html, /AI screen/);
      assert.deepEqual(await read(), before);
      return choices.shift();
    },
  });
  assert.equal(approvals, 2);
  assert.match(JSON.stringify(denied), /denied/i);
  assert.deepEqual(toolOutput(approved, undo.toolId).conflicts, []);
  assert.deepEqual((await read()).screens, []);
  const { items } = await call('trash.list', {});
  assert.deepEqual(items.map(({ entityType, entityId }) => [entityType, entityId]).sort(),
    [['Screen', owner.id], ['Screen', agent.id]].sort());
  assert.equal((await call('trash.restore', { items: items.map(({ entityId, entityType }) => ({ entityId, entityType })) })).restored, 2);
  assert.deepEqual((await read()).screens.map(screen => screen.id).sort(), [owner.id, agent.id].sort());
});

test("undo an AI turn without losing the owner's board edit", { timeout: 150_000 }, async t => {
  const { call, page, turn } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Undo fixture', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Undo these edits' });
  const add = (title, x) => call('design.screen.add', { id, boardId, title, x, frame: 'phone', html: '<h1>' + title + '</h1>' });
  const one = await add('Screen one', 0);
  const two = await add('Screen two', 440);
  const three = await add('Screen three', 880);
  const move = (screen, x) => ({ toolId: 'design.screen.update', input: { boardId, screenId: screen.id, revision: screen.revision, x } });
  const readBoard = () => call('design.board.open', { id, boardId });
  const { results } = await turn([move(one, 60), move(two, 550)], id);
  const [firstMove, secondMove] = results.map(result => toolOutput(result, 'design.screen.update'));
  assert.deepEqual([firstMove.x, secondMove.x], [60, 550]);

  const tab = await page('/design?app=' + id + '&board=' + boardId);
  // The Save button stays visible while the async mutation is in flight.
  const submit = async (button, tool, fields) => {
    const [response] = await Promise.all([
      tab.waitForResponse(response => {
        const request = response.request();
        if (request.method() !== 'POST' || !response.url().endsWith('/api/tools/call')) return false;
        const body = request.postDataJSON();
        return body.tool === tool && body.input.id === id && body.input.boardId === boardId
          && Object.entries(fields).every(([key, value]) => body.input[key] === value);
      }),
      button.click(),
    ]);
    assert.equal(response.status(), 200, await response.text());
  };
  await tab.getByLabel('Selected screen').selectOption(three.id);
  const editor = tab.locator('form').filter({ has: tab.locator('input[name="title"][value="Screen three"]') });
  const x = editor.getByRole('spinbutton', { name: 'X', exact: true });
  assert.equal(await x.inputValue(), String(three.x));
  await x.fill('1040');
  await submit(editor.getByRole('button', { name: 'Save screen' }), 'design.screen.update',
    { screenId: three.id, revision: three.revision, x: 1040 });
  const before = await readBoard();
  assert.equal(before.screens.find(screen => screen.id === three.id).x, 1040);
  await tab.getByText('History', { exact: true }).click({ timeout: 12_000 });
  await submit(tab.getByRole('button', { name: 'Undo AI turn' }), 'design.undo_turn', { turnId: before.turns[0].turnId });
  await tab.getByText('Turn undone.', { exact: true }).waitFor();
  const after = await readBoard();
  assert.equal(after.revision, before.revision + 1);
  assert.deepEqual(after.screens.map(({ id, x, revision }) => ({ id, x, revision })), [
    { id: one.id, x: one.x, revision: firstMove.revision + 1 },
    { id: two.id, x: two.x, revision: secondMove.revision + 1 },
    { id: three.id, x: 1040, revision: three.revision + 1 },
  ]);

  const nextSteps = [move(after.screens[0], 145), move(after.screens[1], 610)];
  const next = await turn(nextSteps, id);
  const nextOne = toolOutput(next.results[0], nextSteps[0].toolId);
  const nextTwo = toolOutput(next.results[1], nextSteps[1].toolId);
  await call('design.screen.update', { id, ...move(nextOne, 210).input });
  const beforeConflict = await readBoard();
  const undo = { toolId: 'design.undo_turn', input: { boardId, turnId: beforeConflict.turns[0].turnId } };
  const conflict = await turn([undo], id);
  assert.deepEqual(toolOutput(conflict.results[0], undo.toolId).conflicts, [one.id]);
  const unchanged = await readBoard();
  assert.equal(unchanged.revision, beforeConflict.revision);
  assert.deepEqual(unchanged.screens.map(screen => screen.x), [210, nextTwo.x, 1040]);
  t.diagnostic('Two AI edits restored in one board revision. Owner edit kept. Overlap changed nothing.');
});

test('undo refuses an owner save between two edits in one AI turn', { timeout: 150_000 }, async t => {
  const { call, page, profile, send } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Two-window undo', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Interleaved edits' });
  const add = (title, x) => call('design.screen.add', { id, boardId, title, x, frame: 'phone', html: '<h1>Initial</h1>' });
  const screen = await add('Shared screen', 0);
  const other = await add('AI-only screen', 440);
  const move = ({ id: screenId, revision }, x) => ({ toolId: 'design.screen.update', input: { boardId, screenId, revision, x } });
  const read = () => call('design.board.open', { id, boardId });

  // The scripted engine waits at the next tool call until the owner save is durable.
  const checkpoint = 'owner-saved';

  const route = '/design?app=' + id + '&board=' + boardId;
  const agentWindow = await page(route);
  const ownerWindow = await page(route);
  const steps = [
    move(other, 500),
    move(screen, 80),
    { ...move({ ...screen, revision: screen.revision + 2 }, 140), waitForFixture: checkpoint },
  ];
  const aiTurn = send(agentWindow, steps);
  // Let an early bridge failure surface while waiting for the first move.
  await Promise.race([ownerWindow.waitForFunction(() => document.querySelector('input[name="x"]')?.value === '80',
    undefined, { timeout: 60_000 }), aiTurn.then(() => assert.fail('AI turn finished before the owner saved'))]);
  const html = '<h1>Owner saved this</h1>';
  await ownerWindow.bringToFront();
  const inspector = ownerWindow.getByRole('complementary', { name: 'Design controls' });
  const sourceField = inspector.locator('textarea[name="html"]:visible');
  await sourceField.fill(html);
  const save = inspector.getByRole('button', { name: 'Save screen' });
  assert.deepEqual(await save.evaluate(button => [...button.form.querySelectorAll(':invalid')].map(field => field.name)), []);
  const toolResponse = tool => ownerWindow.waitForResponse(response =>
    response.url().endsWith('/api/tools/call') && response.request().postDataJSON()?.tool === tool);
  const [ownerSave] = await Promise.all([
    toolResponse('design.screen.update'),
    save.evaluate(button => button.form.requestSubmit(button)),
  ]);
  assert.equal(ownerSave.status(), 200, await ownerSave.text());
  assert.equal((await read()).screens[0].html, html);
  await writeFile(join(dirname(profile), checkpoint), '');

  const { results } = await aiTurn;
  assert.deepEqual(results.map((result, index) => toolOutput(result, steps[index].toolId).x), [500, 80, 140]);
  const before = await read();
  assert.equal(before.screens[0].html, html);
  await ownerWindow.getByText('History', { exact: true }).click();
  const undo = toolResponse('design.undo_turn');
  await ownerWindow.getByRole('button', { name: 'Undo AI turn' }).click();
  const { conflicts } = await (await undo).json();

  const after = await read();
  assert.equal(after.screens[0].html, html, 'Undo erased the HTML saved by the owner between AI edits');
  assert.deepEqual(conflicts, [screen.id]);
  assert.deepEqual(after, before, 'A conflict must not change any screen or the board revision');
  await ownerWindow.getByRole('alert').filter({ hasText: 'Nothing was undone' }).waitFor();
});
