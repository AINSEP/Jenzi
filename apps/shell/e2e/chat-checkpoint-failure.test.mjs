import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createChatHistory } from '@jenzi/chat/server';
import { createChatRuns } from '../server/chat-runs.ts';

// SQLite refuses one kind of frame inside the checkpoint transaction, until the first report restores it.
for (const [commit, frame] of [['the running status', 'status'], ['the reply text after the engine returned', 'agent'], ['the end', 'end']]) {
  test(`a failed commit of ${commit} still ends the reply, reports why and lets the chat go`, async t => {
    const dir = mkdtempSync(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'jenzi-checkpoint-'));
    const history = await createChatHistory(dir, async () => undefined, {
      isAppId: () => true, invalidInput: message => new Error(message), object: value => value, string: value => String(value ?? ''),
    });
    const db = new DatabaseSync(join(dir, 'chat-history.sqlite'));
    t.after(() => { db.close(); history.close(); rmSync(dir, { recursive: true, force: true }); });
    const { id: thread } = await history.dispatch('chat.create', { appId: 'app-a' });
    const { row } = history.runs.claim({ owner: 'jenzi-operator', scope: 'app-a', thread, replyId: 'r' }, 'x');
    db.exec(`CREATE TRIGGER refuse BEFORE INSERT ON jenzi_chat_run_frames WHEN NEW.kind = '${frame}'
      BEGIN SELECT RAISE(ABORT, 'checkpoint refused'); END`);
    const reported = [];
    let released = 0;
    const runs = createChatRuns(history.runs, new AbortController().signal, error => {
      reported.push(error.message);
      db.exec('DROP TRIGGER IF EXISTS refuse');
    });
    await runs.launch(row, undefined, async () => ({ text: 'Done.' }), () => { released++; });
    assert.deepEqual(reported, ['checkpoint refused']);
    assert.equal(released, 1);
    assert.equal(history.runs.byId('jenzi-operator', row.runId, 'app-a', thread).status, 'failed');
    assert.deepEqual(history.runs.frames(row.runId, 0).at(-1).data, { status: 'failed', error: 'Jenzi could not finish this reply.' });
  });
}

for (const type of ['navigate', 'app-link']) {
  test('a failed final checkpoint does not hand off a success-only ' + type, async () => {
    const frames = [];
    const row = { runId: 'run', status: 'queued' };
    const signal = new AbortController().signal;
    const runs = createChatRuns({
      byId: () => row,
      frames: (_, after) => frames.slice(after),
      rewrite() {},
      checkpoint(_, kind, data, status) {
        if (status === 'succeeded') throw new Error('checkpoint refused');
        if (status) row.status = status;
        frames.push({ seq: frames.length + 1, kind, data });
      },
    }, signal, error => assert.equal(error.message, 'checkpoint refused'));
    await runs.launch(row, 'owner', async (_, _agent, emit) => {
      emit({ type, route: '/apps', actor: 'agent' });
      return { text: 'Done.' };
    }, () => {});
    const received = [];
    await runs.follow(row, 0, 'owner', signal, kind => received.push(kind));
    assert.equal(row.status, 'failed');
    assert.equal(received.at(-1), 'end');
    assert.ok(!received.includes('window'));
  });
}
