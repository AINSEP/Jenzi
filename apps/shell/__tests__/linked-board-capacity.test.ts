import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bindExpoPreview, InvalidBoardCommand } from '../server/composition/slices/preview.ts';
import { createPortPlan } from '../server/port-plan.ts';

test('a full Linked board keeps its tasks editable and isolates each app’s board state', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-board-capacity-'));
  const portPlan = createPortPlan(5840, '5840-5849');
  const { linked, close } = bindExpoPreview(dir, 'http://127.0.0.1:5840', portPlan);
  t.after(async () => {
    try { await close(); }
    finally { await rm(dir, { recursive: true }); }
  });

  const first = '11111111-1111-4111-8111-111111111111';
  const second = '22222222-2222-4222-8222-222222222222';
  const initial = linked.board(first);
  for (let count = initial.tasks.length; count < 100; count++) {
    linked.board(first, { type: 'add', title: 'Task ' + (count + 1) });
  }
  const full = linked.board(first);
  assert.equal(full.tasks.length, 100);
  assert.equal(full.tasks[0]?.title, 'Task 100');
  assert.equal(full.revision, 100 - initial.tasks.length);
  assert.throws(() => linked.board(first, { type: 'add', title: 'One too many' }),
    error => error instanceof InvalidBoardCommand && error.message === 'The Board is full.' && error.status === 409);
  assert.throws(() => linked.board(first, { type: 'toggle', id: 'missing' }),
    error => error instanceof InvalidBoardCommand && error.message === 'Task not found.' && error.status === 400);
  assert.strictEqual(linked.board(first), full);

  const task = full.tasks[0]!;
  const edited = linked.board(first, { type: 'toggle', id: task.id });
  assert.deepEqual(edited.tasks[0], { ...task, done: true });
  assert.equal(edited.revision, full.revision + 1);
  assert.deepEqual(linked.board(second), initial);
  linked.revoke(first, false);
  assert.strictEqual(linked.board(first), edited);
  linked.revoke(first, true);
  assert.deepEqual(linked.board(first), initial);
});
