import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';
import { answerApproval, approvalCard } from './fixtures/chat-approval.mjs';

test('a turn interrupted by a shell restart offers Retry and resends the same message', { timeout: 120_000 }, async t => {
  const { call, page, profile, restartShell } = await actionFixture(t, {
    scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, selectFixtureModel: true,
  });
  const { id } = await call('apps.create', { name: 'Restart retry' });
  const { id: sibling } = await call('chat.create', { appId: id });
  const siblingText = 'Separate conversation';
  await call('chat.save', { appId: id, id: sibling, message: { id: randomUUID(), role: 'user', content: siblingText } });
  const { id: thread } = await call('chat.create', { appId: id });
  const original = 'No redo the whole app with Expo UI now';
  await call('chat.save', { appId: id, id: thread, message: { id: randomUUID(), role: 'user', content: original } });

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
  const composer = dock.locator('textarea.jini-composer-input');
  async function selectThread(key) {
    const toggle = tab.getByRole('button', { name: 'Toggle assistant', exact: true });
    await dock.or(toggle).first().waitFor();
    if (!await dock.isVisible()) await toggle.click();
    await composer.waitFor({ timeout: 15_000 });
    await dock.getByRole('button', { name: 'Chats', exact: true }).click();
    const menu = tab.getByTestId('conversation-menu');
    await menu.waitFor();
    await menu.getByTestId('conversation-select-' + key).click();
    // Jini delays selection to allow double-click rename. A restored transcript can
    // already be visible while the menu is still waiting to commit that click.
    await menu.waitFor({ state: 'hidden' });
    await tab.getByTestId('admin-chat-driver-root')
      .and(tab.locator('[data-conversation-id="' + key + '"]')).waitFor({ state: 'attached' });
  }
  const failed = dock.locator('[data-run-status="failed"]');
  const retry = dock.locator('.jenzi-chat-retry').getByRole('button', { name: 'Retry', exact: true });
  const enabledRetry = retry.and(dock.getByRole('button', { disabled: false }));
  // The saved engine may no longer be usable when opening a recovered thread.
  const blocked = route => route.request().postDataJSON()?.tool === 'agent.inventory'
    ? route.fulfill({ json: [{ id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok',
      unsupportedReason: 'Fixture cannot enforce native limits.' }] })
    : route.fallback();
  await tab.route('**/api/tools/call', blocked);
  await tab.reload();
  await selectThread(thread);
  await failed.waitFor({ timeout: 15_000 });
  await dock.getByRole('alert').filter({ hasText: 'Fixture cannot enforce native limits.' }).waitFor();
  assert.equal(await enabledRetry.count(), 0, 'Retry respects an unavailable engine');
  await tab.unroute('**/api/tools/call', blocked);
  await tab.reload();
  await selectThread(thread);
  await failed.waitFor({ timeout: 15_000 });
  await retry.waitFor({ timeout: 15_000 });
  await selectThread(sibling);
  // The header names the chat by the same text, so look in the transcript.
  await dock.locator('.jini-message-content').getByText(siblingText, { exact: true }).waitFor();
  await retry.waitFor({ state: 'hidden' });
  await selectThread(thread);
  await failed.waitFor();
  await enabledRetry.waitFor();
  assert.equal(await dock.getByRole('button', { name: 'Retry turn' }).count(), 0, 'Only one Retry is offered');
  const draft = 'Keep this unsent draft';
  await composer.fill(draft);
  await dock.getByTestId('composer-attachment-input').setInputFiles({
    name: 'private.txt', mimeType: 'text/plain', buffer: Buffer.from('For a different turn'),
  });
  const remove = dock.getByRole('button', { name: 'Remove private.txt', exact: true });
  await remove.waitFor();
  assert.equal(await enabledRetry.count(), 0, 'Retry must not submit the staged attachment');
  await remove.click();
  await enabledRetry.waitFor();
  assert.deepEqual(starts, [], 'A restarted turn must not resend itself without a click');
  const started = tab.waitForRequest(request => request.url().endsWith('/api/tools/call')
    && request.postDataJSON()?.tool === 'agent.reply.start', { timeout: 20_000 });
  await retry.click();
  const input = (await started).postDataJSON().input;
  assert.equal(input.message, original, 'Retry must resend the same user message');
  assert.equal(input.id, id, 'Retry must stay in the same app binding');
  assert.equal(input.threadId, thread, 'Retry must stay in the same chat');
  assert.deepEqual(input.attachmentRefs ?? [], []);
  assert.deepEqual(input.folders ?? [], []);
  await dock.locator('[data-run-status="succeeded"]').last().waitFor({ timeout: 40_000 });
  await retry.waitFor({ state: 'hidden' });
  assert.equal(starts.length, 1, 'Retry must launch exactly once');
  assert.equal(await composer.inputValue(), draft, 'Retry must preserve unsent work');
});

test('an engine that dies halfway through a tool step ends the reply, and Retry completes it', { timeout: 120_000 }, async t => {
  const fx = await actionFixture(t, {
    scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, selectFixtureModel: true,
  });
  // Name the engine process, so the test can kill exactly it while its tool call is open.
  const engine = join(fx.scratch, 'bin', 'claude');
  const source = await readFile(engine, 'utf8');
  const marker = 'record({ args, prompt, resume, session, cwd: process.cwd() });';
  assert.ok(source.includes(marker));
  await writeFile(engine, source.replace(marker, 'record({ args, prompt, resume, session, cwd: process.cwd(), pid: process.pid });'));
  const { id } = await fx.call('apps.create', { name: 'Died mid-step', platform: 'react' });
  const read = () => fx.call('workspace.read_source', { id });
  const path = 'web/src/old.css';
  await fx.call('workspace.write_files', { id, revision: (await read()).revision, files: {
    'web/src/main.jsx': 'export {};', [path]: '.old { color: teal; }',
  } });
  const before = await read();

  const tab = await fx.page('/workspace?app=' + id);
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  const card = approvalCard(tab);
  const steps = [{ toolId: 'workspace.delete_files', input: { paths: [path] }, target: randomUUID() }];
  await dock.locator('textarea.jini-composer-input').fill('Delete the old stylesheet. Fixture tool calls '
    + Buffer.from(JSON.stringify(steps)).toString('base64url'));
  await dock.getByRole('button', { name: 'Send', exact: true }).click({ timeout: 15_000 });
  await card.getByText(path, { exact: true }).waitFor({ timeout: 20_000 });
  const firstCard = await card.getAttribute('data-card-id');
  const [first] = (await fx.log()).filter(row => row.args);
  assert.ok(first.pid);
  process.kill(first.pid, 'SIGKILL');

  // The reply ends as failed, the unanswerable card closes, and nothing was deleted.
  await dock.locator('[data-run-status="failed"]').last().waitFor({ timeout: 30_000 });
  await card.waitFor({ state: 'detached', timeout: 15_000 });
  assert.deepEqual(await read(), before);

  await dock.getByRole('button', { name: 'Retry', exact: true, disabled: false }).click({ timeout: 15_000 });
  await card.getByText(path, { exact: true }).waitFor({ timeout: 20_000 });
  assert.notEqual(await card.getAttribute('data-card-id'), firstCard);
  await answerApproval(tab, 'Allow once');
  await dock.locator('[data-run-status="succeeded"]').last().waitFor({ timeout: 40_000 });
  assert.equal((await read()).files[path], undefined);
  assert.equal((await fx.log()).filter(row => row.args).length, 2, 'Retry must launch exactly once');
});

test('the crash reader identifies a killed agent child', { timeout: 90_000 }, async t => {
  const taggedTrace = process.env.JENZI_TRACE_SQLITE;
  delete process.env.JENZI_TRACE_SQLITE;
  const fx = await actionFixture(t, {
    scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, selectFixtureModel: true,
  }).finally(() => {
    if (taggedTrace !== undefined) process.env.JENZI_TRACE_SQLITE = taggedTrace;
  });
  const engine = join(fx.scratch, 'bin', 'claude');
  const source = await readFile(engine, 'utf8');
  const marker = 'record({ args, prompt, resume, session, cwd: process.cwd() });';
  assert.ok(source.includes(marker));
  await writeFile(engine, source.replace(marker, marker + "\nprocess.kill(process.pid, 'SIGKILL');"));
  const reply = await fx.request('agent.reply', {
    prompt: 'Fixture child crash', selection: { agentId: 'claude', model: 'claude-sonnet-fixture' },
  }, 'text/event-stream', AbortSignal.timeout(30_000));
  assert.equal(reply.status, 200);
  await reply.text();
  const crashResponse = await fetch(fx.url + '/api/admin/v1/local-observability/crashes', {
    headers: { ...fx.sessionHeaders(), 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(crashResponse.status, 200);
  const startupResponse = await fetch(fx.url + '/api/admin/v1/local-observability/startup', {
    headers: { ...fx.sessionHeaders(), 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(startupResponse.status, 200);
  assert.deepEqual((await startupResponse.json()).rows.map(row => row.name).sort(), ['Jenzi API', 'Jenzi listener']);
  const { rows } = await crashResponse.json();
  assert.deepEqual(rows.map(({ role, reason, lastOperation }) => ({ role, reason, lastOperation })), [
    { role: 'cli-child', reason: 'SIGKILL', lastOperation: 'agent.claude' },
  ]);
});
