import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('a turn interrupted by a shell restart offers Retry and resends the same message', { timeout: 120_000 }, async t => {
  const { call, page, profile, restartShell } = await actionFixture(t, {
    scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, selectFixtureModel: true,
  });
  const created = await call('apps.create', { name: 'Restart retry' });
  assert.equal(created.status, 200);
  const { id } = await created.json();
  const chat = await call('chat.create', { appId: id });
  assert.equal(chat.status, 200);
  const { id: thread } = await chat.json();
  const original = 'No redo the whole app with Expo UI now';
  const saved = await call('chat.save', { appId: id, id: thread, message: { id: randomUUID(), role: 'user', content: original } });
  assert.equal(saved.status, 200);

  // A turn still running when its process dies. The next shell startup ends it as failed.
  const runId = randomUUID();
  const replyId = randomUUID();
  const db = new DatabaseSync(join(profile, 'chat-history.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
    const now = Date.now();
    db.prepare(`INSERT INTO jenzi_chat_runs (runId, owner, scope, thread, replyId, fingerprint, status, seq)
      VALUES (?, 'jenzi-operator', ?, ?, ?, 'restart-seed', 'running', 1)`).run(runId, id, thread, replyId);
    db.prepare('INSERT INTO jenzi_chat_run_frames (runId, seq, kind, data) VALUES (?, 1, ?, ?)')
      .run(runId, 'agent', JSON.stringify({ kind: 'text', text: 'Working on the app…' }));
    db.prepare(`INSERT INTO ai_chat_messages (id, conversation_id, role, content, run_id, run_status, position, created_at, started_at)
      VALUES (?, ?, 'assistant', '', ?, 'running',
        (SELECT COALESCE(MAX(position), -1) + 1 FROM ai_chat_messages WHERE conversation_id = ?), ?, ?)`)
      .run(runId, thread, runId, thread, now, now);
  } finally { db.close(); }

  await restartShell();
  const tab = await page('/workspace?app=' + id);
  const starts = [];
  tab.on('request', request => {
    if (request.method() !== 'POST' || !request.url().endsWith('/api/tools/call')) return;
    let body;
    try { body = request.postDataJSON(); } catch { return; }
    if (body?.tool === 'agent.reply.start') starts.push(body.input);
  });
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await dock.getByPlaceholder('Message Jenzi…').waitFor({ timeout: 15_000 });
  await dock.getByRole('button', { name: 'Chats', exact: true }).click();
  await tab.getByTestId('conversation-menu').waitFor();
  await tab.getByTestId('conversation-select-' + thread).click();
  await dock.getByText(/Working on the app/).waitFor({ timeout: 15_000 });
  const retry = dock.locator('.jenzi-chat-retry').getByRole('button', { name: 'Retry', exact: true });
  await retry.waitFor({ timeout: 15_000 });
  assert.deepEqual(starts, [], 'A restarted turn must not resend itself without a click');
  const started = tab.waitForRequest(request => request.url().endsWith('/api/tools/call')
    && request.postDataJSON()?.tool === 'agent.reply.start', { timeout: 20_000 });
  await retry.click();
  const input = (await started).postDataJSON().input;
  assert.equal(input.message, original, 'Retry must resend the same user message');
  assert.equal(input.id, id, 'Retry must stay in the same app binding');
  assert.equal(input.threadId, thread, 'Retry must stay in the same chat');
  await dock.locator('[data-run-status="succeeded"]').last().waitFor({ timeout: 40_000 });
});
