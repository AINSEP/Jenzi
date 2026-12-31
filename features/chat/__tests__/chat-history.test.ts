import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createChatHistory } from '../src/server/chat-history.ts';

async function historyFixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-chat-history-'));
  const history = await createChatHistory(dir, async () => undefined, {
    isAppId: value => /^[\w-]+$/.test(value),
    invalidInput: message => new Error(message),
    object(value) {
      assert.ok(value && typeof value === 'object' && !Array.isArray(value));
      return value as Record<string, unknown>;
    },
    string(value, max) {
      assert.equal(typeof value, 'string');
      assert.ok(typeof value === 'string' && value.length <= max);
      return value;
    },
  });
  t.after(async () => {
    try { history.close(); }
    finally { await rm(dir, { recursive: true }); }
  });
  return history;
}

async function createThread(history: Awaited<ReturnType<typeof historyFixture>>, appId?: string) {
  const created = await history.dispatch('chat.create', { appId });
  assert.ok(created && 'id' in created && typeof created.id === 'string');
  return created.id;
}

const owner = 'jenzi-operator';

test('active replies block chat deletion and settled receipts stay scoped to their app', async t => {
  const history = await historyFixture(t);
  const { dispatch, runs } = history;
  const thread = await createThread(history, 'app-a');
  const otherThread = await createThread(history, 'app-b');
  const key = { owner, scope: 'app-a', thread, replyId: 'reply' };
  const { row } = runs.claim(key, 'prompt fingerprint');
  const duplicate = runs.claim(key, 'different prompt fingerprint');
  assert.deepEqual(duplicate, { row, won: false });
  await assert.rejects(dispatch('chat.delete', { appId: 'app-a', id: thread }), /Wait for the reply to finish/);

  runs.checkpoint(row.runId, 'status', { status: 'running' }, 'running');
  assert.deepEqual(runs.recentRuns(owner, 'app-a', 10), []);
  await assert.rejects(dispatch('chat.delete', { appId: 'app-a', id: thread }), /Wait for the reply to finish/);

  const other = runs.claim({ owner, scope: 'app-b', thread: otherThread, replyId: 'reply' }, 'another prompt');
  runs.checkpoint(other.row.runId, 'end', { status: 'succeeded' }, 'succeeded');
  runs.checkpoint(row.runId, 'agent', { kind: 'text', text: 'Private reply text' });
  runs.checkpoint(row.runId, 'end', { status: 'failed', error: 'The engine stopped' }, 'failed');

  const receipts = runs.recentRuns(owner, 'app-a', 10);
  assert.equal(receipts.length, 1);
  const { startedAt, endedAt, ...receipt } = receipts[0]!;
  assert.ok(Number.isInteger(startedAt) && endedAt !== undefined && endedAt >= startedAt);
  assert.deepEqual(receipt, { runId: row.runId, status: 'failed', appId: 'app-a', error: 'The engine stopped' });
  assert.deepEqual(runs.recentRuns('another-owner', undefined, 10), []);
  assert.deepEqual(await dispatch('chat.delete', { appId: 'app-a', id: thread }), {});
  assert.deepEqual(runs.recentRuns(owner, 'app-a', 10), []);
  assert.deepEqual(runs.recentRuns(owner, 'app-b', 10).map(result => result.runId), [other.row.runId]);
});

test('retry carries the last interrupted reply’s app and bounded tool evidence', async t => {
  const history = await historyFixture(t);
  const { runs } = history;
  const thread = await createThread(history);
  const key = { owner, scope: 'agent', thread, replyId: 'original' };
  const { row: original } = runs.claim(key, 'original prompt');
  runs.checkpoint(original.runId, 'status', { status: 'running' }, 'running');
  runs.linkCreation(owner, thread, 'original', 'created-app');
  const replyTail = 'a'.repeat(4000);
  runs.checkpoint(original.runId, 'agent', { kind: 'text', text: 'old prefix ' + replyTail });
  runs.checkpoint(original.runId, 'agent', {
    kind: 'tool_use', id: 'tool-1', name: 'read_state', input: { value: 'private tool argument' },
  });
  runs.checkpoint(original.runId, 'agent', {
    kind: 'tool_result', toolUseId: 'tool-1', isError: true, content: 'b'.repeat(605),
  });
  runs.checkpoint(original.runId, 'end', { status: 'failed' }, 'failed');

  const retryKey = { ...key, replyId: 'retry' };
  const { row: retry } = runs.claim(retryKey, 'retry prompt');
  assert.throws(() => runs.retry(retryKey, 'original'), /retry is no longer active/);
  runs.checkpoint(retry.runId, 'status', { status: 'running' }, 'running');
  assert.deepEqual(runs.retry(retryKey, 'imported-reply'), { appId: undefined, context: '' });
  assert.deepEqual(runs.retry(retryKey, 'original'), {
    appId: 'created-app',
    context: JSON.stringify({ partial: replyTail, recentResults: ['read_state failed ' + 'b'.repeat(600)] }),
  });
  runs.checkpoint(retry.runId, 'end', { status: 'failed' }, 'failed');

  const latestKey = { ...key, replyId: 'latest' };
  const { row: latest } = runs.claim(latestKey, 'latest prompt');
  runs.checkpoint(latest.runId, 'status', { status: 'running' }, 'running');
  assert.throws(() => runs.retry(latestKey, 'original'), /no longer the last interrupted reply/);
  assert.deepEqual(runs.retry(latestKey, 'retry'), {
    appId: 'created-app', context: JSON.stringify({ partial: '', recentResults: [] }),
  });
});

test('file actions come only from the matching app, thread and run', async t => {
  const history = await historyFixture(t);
  const thread = await createThread(history, 'app-a');
  const key = { owner, scope: 'app-a', thread, replyId: 'first' };
  const { row } = history.runs.claim(key, 'first');
  const other = history.runs.claim({ ...key, replyId: 'second' }, 'second');
  const files = [{ fileId: 'source', path: 'src/demo.ts' }];
  history.runs.checkpoint(row.runId, 'end', { status: 'succeeded', savedFiles: files }, 'succeeded');
  history.runs.checkpoint(other.row.runId, 'end', { status: 'succeeded' }, 'succeeded');
  const input = { appId: 'app-a', thread, runId: row.runId };
  const links = (change = {}) => history.dispatch('chat.file_links', { ...input, ...change });
  assert.deepEqual(await links(), files);
  assert.deepEqual(await links({ appId: 'app-b' }), []);
  assert.deepEqual(await links({ thread: 'another' }), []);
  assert.deepEqual(await links({ runId: other.row.runId }), []);
});
