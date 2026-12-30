import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createChatHistory } from '@jenzi/chat/server';
import { createChatRuns } from '../server/chat-runs.ts';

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

test('a newer turn in the same window owns automatic navigation', async t => {
  const dir = mkdtempSync(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'jenzi-window-scope-'));
  const history = await createChatHistory(dir, async () => undefined, {
    isAppId: value => /^[\w-]+$/.test(value), invalidInput: message => new Error(message),
    object: value => value, string: value => String(value ?? ''),
  });
  t.after(() => { history.close(); rmSync(dir, { recursive: true, force: true }); });
  const owner = 'jenzi-operator';
  const scope = 'agent';
  const signal = new AbortController().signal;
  const runs = createChatRuns(history.runs, signal, error => assert.fail(error));
  async function start(windowId, route, wait) {
    const { id: thread } = await history.dispatch('chat.create', {});
    const { row } = history.runs.claim({ owner, scope, thread, replyId: 'test-reply' }, 'test');
    const done = runs.launch(row, windowId, async (_signal, _agent, window) => {
      await wait;
      window({ type: 'navigate', route, actor: 'agent' });
      return { text: 'Finished' };
    }, () => {});
    return { row, done, windowId };
  }
  const buffered = await start('owner-window', '/plugins');
  await buffered.done;
  const olderWait = Promise.withResolvers();
  const older = await start('owner-window', '/settings', olderWait.promise);
  const latest = await start('owner-window', '/trash');
  const other = await start('second-window', '/appearance');
  await Promise.all([latest.done, other.done]);
  olderWait.resolve();
  await older.done;
  async function landings({ row, windowId }) {
    const routes = [];
    await runs.follow(row, 0, windowId, signal, (kind, event) => {
      if (kind === 'window' && event.type === 'navigate') routes.push(event.route);
    });
    return routes;
  }
  assert.deepEqual(await landings(latest), ['/trash']);
  assert.deepEqual(await landings(other), ['/appearance']);
  assert.deepEqual(await landings(older), []);
  assert.deepEqual(await landings(buffered), []);
  assert.equal(history.runs.byId(owner, older.row.runId, scope, older.row.thread)?.status, 'succeeded');
});
