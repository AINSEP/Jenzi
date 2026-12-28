import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { toolTurnCapMessageId } from '@jini-ai/chat/core';
import { createChatHistory } from '@jenzi/chat/server';
import { createChatRuns } from '../server/chat-runs.ts';

// The engine's work is already done, but the host is still saving edits when Stop arrives.
for (const stopped of [true, false]) {
  test(`a step-limit reply ${stopped ? 'stopped right after its notice ends stopped with no Continue' : 'left alone offers Continue'}`, async t => {
    const dir = mkdtempSync(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'jenzi-step-stop-'));
    const history = await createChatHistory(dir, async () => undefined, {
      isAppId: () => true, invalidInput: message => new Error(message), object: value => value, string: value => String(value ?? ''),
    });
    t.after(() => { history.close(); rmSync(dir, { recursive: true, force: true }); });
    const { id: thread } = await history.dispatch('chat.create', { appId: 'app-a' });
    const { row } = history.runs.claim({ owner: 'jenzi-operator', scope: 'app-a', thread, replyId: 'r' }, 'x');
    const runs = createChatRuns(history.runs, new AbortController().signal, error => { throw error; });
    const noticed = Promise.withResolvers();
    const saved = Promise.withResolvers();
    const done = runs.launch(row, undefined, async (_signal, event) => {
      event({ kind: 'status', label: 'This reply reached its step limit.', code: 'max_tool_turns' });
      noticed.resolve();
      await saved.promise;
      return { text: 'Partial work.' };
    }, () => {});
    await noticed.promise;
    const stop = stopped ? runs.stop(history.runs.byId('jenzi-operator', row.runId, 'app-a', thread)) : undefined;
    saved.resolve();
    await done;
    const messages = await history.dispatch('chat.messages', { appId: 'app-a', id: thread });
    assert.equal(messages.at(-1).runStatus, stopped ? 'canceled' : 'succeeded');
    assert.equal(toolTurnCapMessageId({ messages }) === null, stopped);
    if (stopped) assert.equal((await stop).status, 'canceled');
  });
}
