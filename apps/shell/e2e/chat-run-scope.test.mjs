import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createChatHistory } from '@jenzi/chat/server';

test('the shared run lookup for follow, stop and status requires the exact chat scope', async t => {
  const dir = mkdtempSync(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'jenzi-run-scope-'));
  const history = await createChatHistory(dir, async () => undefined, {
    isAppId: value => /^[\w-]+$/.test(value), invalidInput: message => new Error(message),
    object: value => value, string: value => String(value ?? ''),
  });
  t.after(() => { history.close(); rmSync(dir, { recursive: true, force: true }); });
  const owner = 'jenzi-operator';
  const scope = 'app-a';
  const { id: thread } = await history.dispatch('chat.create', { appId: scope });
  const { id: otherThread } = await history.dispatch('chat.create', { appId: scope });
  const { row } = history.runs.claim({ owner, scope, thread, replyId: 'test-reply' }, 'test');
  assert.equal(history.runs.byId(owner, row.runId, scope, thread)?.runId, row.runId);
  await t.test('same owner and thread do not substitute for app scope', () => {
    assert.equal(history.runs.byId(owner, row.runId, 'app-b', thread) === undefined, true, 'run lookup must refuse a different app');
    assert.equal(history.runs.byId(owner, row.runId, 'agent', thread), undefined);
  });
  await t.test('same owner and app do not substitute for thread scope', () => {
    assert.equal(history.runs.byId(owner, row.runId, scope, otherThread) === undefined, true, 'run lookup must refuse a different thread');
  });
  await t.test('same app and thread do not substitute for owner', () => {
    assert.equal(history.runs.byId('other-owner', row.runId, scope, thread), undefined);
  });
  await t.test('opening the chat restores a failure carried only by the end frame', async () => {
    const error = 'The engine stopped responding.';
    history.runs.checkpoint(row.runId, 'end', { status: 'failed', error }, 'failed');
    const [reply] = await history.dispatch('chat.messages', { appId: scope, id: thread });
    const notice = reply.events.at(-1);
    assert.equal(notice.code, 'run_terminal');
    assert.equal(notice.label, error);
    assert.match(notice.detail, /try again/i);
  });
});
