// jini-first: glue — exercise Jenzi's app, chat, Preview and owner review surfaces.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { answerApproval, approvalCard } from '../../apps/shell/e2e/fixtures/chat-approval.mjs';
import { followAppLink } from '../../apps/shell/e2e/fixtures/app-link.mjs';
import { addItem, currentWeb, verifyLanding } from './journey.mjs';

const notes = {
  'web/src/draft-a.css': '/* Spring hours */\n',
  'web/src/draft-b.css': '/* Summer hours */\n',
};
const targetName = 'Harbor Notes';
const counter = `import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
function App() {
  const [total, setTotal] = useState(0);
  return <main><h1>Stock Count</h1><p>Total: {total}</p>
    <button onClick={() => setTotal(total + 2)}>Add one</button></main>;
}
createRoot(document.getElementById('root')).render(<App />);
`;
const approvalOffers = events => events.filter(({ kind, data }) => kind === 'window' &&
  data.type === 'confirmation' && data.html);
const diskFile = (profile, id, path) => join(profile, id, 'files', path);

export async function prepareEveryday({ item, call, page }, before) {
  if (item.seedFiles || item.seedCounter) {
    const files = item.seedCounter ? { 'web/src/main.jsx': counter } : notes;
    await call('workspace.write_files', { id: before.id, revision: before.revision, files });
    Object.assign(before, await call('workspace.read_source', { id: before.id }));
  }
  if (item.otherApp) {
    const { id } = await call('apps.create', { name: targetName, platform: 'react' });
    const { revision } = await call('workspace.read_source', { id });
    await call('workspace.write_files', { id, revision, files: { 'web/src/main.jsx': before.files['web/src/main.jsx'] } });
    before.other = { id, ...await call('workspace.read_source', { id }) };
    await page.reload();
  }
}

async function openAssistant(page) {
  const dock = page.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await page.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  return dock;
}

async function enterAppChat(page, name) {
  const dock = await openAssistant(page);
  await dock.getByRole('group', { name: 'Chat scope' }).getByText('App: ' + name, { exact: true }).waitFor();
}

export async function beforeEverydayTurn({ page }, turn) {
  const dock = turn.newChat || turn.attachment ? await openAssistant(page) : undefined;
  if (turn.newChat) {
    await page.getByRole('button', { name: 'Chats', exact: true }).click();
    await page.getByTestId('conversation-new').click();
  }
  if (turn.attachment) {
    const direct = dock.locator('button[aria-label="Attach files"]');
    const menu = dock.getByRole('button', { name: 'Add context', exact: true });
    await direct.or(menu).waitFor();
    const trigger = await direct.isVisible() ? direct : dock.getByRole('menuitem', { name: 'Attach files', exact: true });
    if (trigger !== direct) await menu.click({ timeout: 15_000 });
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15_000 }), trigger.click({ timeout: 15_000 })]);
    const uploaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/attachments' &&
      response.request().method() === 'POST', { timeout: 15_000 });
    void uploaded.catch(() => {});
    await chooser.setFiles({
      name: 'heading.txt', mimeType: 'text/plain', buffer: Buffer.from(turn.attachment + '\n'),
    });
    assert.ok((await uploaded).ok(), 'The shell refused the text attachment');
    await dock.locator('[data-testid="attachment-chip"][data-attachment-name="heading.txt"]').waitFor();
  }
}

export async function answerFileReview({ page, profile, result }, before, { paths, decision }) {
  const card = approvalCard(page);
  await card.getByText('Delete these source files?', { exact: true }).waitFor({ timeout: 0 });
  assert.equal(await card.count(), 1);
  assert.deepEqual((await card.locator('dt:text-is("File") + dd').allTextContents()).sort(), [...paths].sort(),
    'The approval must cover exactly the fixture files');
  for (const path of paths) {
    assert.deepEqual(await readFile(diskFile(profile, before.id, path)), Buffer.from(before.files[path]),
      'Source changed before the owner reviewed the deletion');
  }
  const response = page.waitForResponse(res => {
    if (!res.url().endsWith('/api/tools/call') || res.request().method() !== 'POST') return false;
    const { tool, input } = res.request().postDataJSON();
    return tool === 'workspace.confirmation_answer' && input.decision === decision;
  });
  void response.catch(() => {});
  await answerApproval(page, decision === 'approve' ? 'Allow once' : 'Deny');
  assert.ok((await response).ok(), 'The shell rejected the file review answer');
  result.approvals.push(decision + ' · ' + paths.join(', '));
}

async function preview({ call, page, url }, id) {
  const route = url + '/workspace?app=' + id + '&tab=preview';
  if (page.url() !== route) await page.goto(route);
  const source = await call('workspace.read_source', { id });
  const artifact = await call('workspace.preview', { id });
  assert.equal(artifact.error, undefined);
  assert.equal(artifact.artifact?.revision, source.revision.revisionId);
  return currentWeb(page, { platform: 'react' }, source);
}

export async function checkEverydayTurn(context, before, completed, turns, turn) {
  const { call, item, page, profile, result } = context;
  const expect = turn.expect;
  if (turn.attachment) assert.equal(completed.input.attachmentRefs?.length, 1, 'The chat omitted the attachment');
  if (turn.review) assert.equal(approvalOffers(completed.events).length, 1, 'Expected one batch review');
  else {
    assert.equal(approvalOffers(completed.events).length, 0, 'Unexpected confirmation');
    assert.ok(!completed.events.some(({ data }) => data.kind === 'approval_request'), 'Unexpected approval request');
  }
  if (!expect) return;

  const target = expect.target ? before.other : before;
  const id = target?.id;
  const after = id && await call('workspace.read_source', { id });
  if (expect.files || expect.restore) {
    const expected = expect.restore ? target.files : { ...target.files, ...expect.files };
    const present = Object.fromEntries(Object.entries(expected).filter(([, contents]) => contents !== null));
    assert.deepEqual(after.files, present, 'Saved source differs from the expected file set');
    for (const [path, content] of Object.entries(expected)) {
      const bytes = readFile(diskFile(profile, id, path));
      if (content === null) await assert.rejects(bytes, { code: 'ENOENT' });
      else assert.deepEqual(await bytes, Buffer.from(content), 'Unexpected bytes in ' + path);
    }
  }
  if (expect.edited) {
    const baseline = expect.edited === 'previous' ? turns.at(-2).source : target;
    assert.ok(!isDeepStrictEqual(after.files, baseline.files), 'Expected an actual source edit');
  }
  if (expect.capture) completed.source = after;
  if (expect.openTarget) {
    const { other } = before;
    assert.deepEqual(after.files, before.files);
    assert.deepEqual(after.revision, before.revision);
    await followAppLink(page, completed.events, completed.originalUrl, '/workspace?app=' + other.id + '&tab=preview');
    await enterAppChat(page, targetName);
    const { id: otherId, ...otherSource } = other;
    assert.deepEqual(await call('workspace.read_source', { id: otherId }), otherSource);
  }
  if (expect.target) {
    assert.equal(completed.input.id, id, 'The edit was not sent from the intended app chat');
    const original = await call('workspace.read_source', { id: before.id });
    assert.deepEqual(original.files, before.files);
    assert.deepEqual(original.revision, before.revision);
    assert.deepEqual((await call('apps.list', {})).map(app => app.id).sort(), [id, before.id].sort());
  }
  if (expect.landing) {
    const apps = await call('apps.list', {});
    assert.equal(apps.length, 1);
    await verifyLanding(context, completed, apps[0], id);
    await enterAppChat(page, apps[0].name);
  }
  if (expect.heading || expect.navigation || expect.add || expect.form || expect.persistedGuest || expect.total !== undefined) {
    const previewId = id ?? (await call('apps.list', {}))[0].id;
    const frame = await preview(context, previewId);
    if (expect.heading) await frame.getByRole('heading', { name: expect.heading, exact: true }).waitFor();
    if (expect.navigation) {
      await frame.getByRole('link', { name: 'Hours', exact: true }).click();
      await frame.getByRole('heading', { name: 'Opening Hours', exact: true }).waitFor();
      assert.equal(await frame.getByRole('heading', { name: 'Garden Club', exact: true }).count(), 0);
      await frame.getByRole('link', { name: 'Home', exact: true }).click();
      await frame.getByRole('heading', { name: 'Garden Club', exact: true }).waitFor();
      assert.equal(await frame.getByRole('heading', { name: 'Opening Hours', exact: true }).count(), 0);
    }
    if (expect.add) await addItem(frame);
    if (expect.form) {
      const add = frame.getByRole('button', { name: 'Add', exact: true });
      const name = frame.getByRole('textbox', { name: 'Name', exact: true });
      const error = frame.getByText('Enter a name', { exact: true });
      const entries = frame.getByRole('listitem');
      await add.waitFor();
      const initialCount = await entries.count();
      assert.equal(await error.count(), 0, 'Validation error shown before submit');
      await name.fill('');
      await add.click();
      await error.waitFor();
      assert.equal(await entries.count(), initialCount, 'Blank submission added an entry');
      await name.fill('Rowan Birch');
      await add.click();
      await entries.filter({ hasText: 'Rowan Birch' }).waitFor();
      assert.equal(await entries.count(), initialCount + 1);
      await error.waitFor({ state: 'hidden' });
      await page.reload();
      const reloaded = await currentWeb(page, { platform: 'react' }, after);
      await reloaded.getByText('Rowan Birch', { exact: true }).waitFor();
    }
    if (expect.persistedGuest) await frame.getByText('Rowan Birch', { exact: true }).waitFor();
    if (expect.total !== undefined) {
      await frame.getByRole('button', { name: 'Add one', exact: true }).click();
      await frame.getByRole('button', { name: 'Add one', exact: true }).click();
      await frame.getByText('Total: ' + expect.total, { exact: true }).waitFor();
    }
  }
  if (expect.backend) {
    const status = await call('workspace.backend_status', { id });
    assert.equal(status.state, expect.backend);
  }
  if (expect.history || expect.reply) {
    const historyTurns = expect.history ? turns : [completed];
    const threadIds = historyTurns.map(({ input }) => input.threadId);
    assert.ok(threadIds.every(Boolean), 'Missing saved thread ID');
    if (expect.history === 'separate') assert.equal(new Set(threadIds).size, historyTurns.length);
    if (expect.history === 'resumed') assert.equal(new Set(threadIds).size, 1);
    await page.reload();
    for (const finished of historyTurns) {
      const messages = await call('chat.messages', { appId: id, id: finished.input.threadId });
      const assistant = messages.find(message => message.id === finished.input.replyId);
      assert.equal(assistant?.runStatus, finished === turns[0] && expect.history === 'resumed' ? 'canceled' : 'succeeded');
      if (expect.history) {
        const threadTurns = historyTurns.filter(other => other.input.threadId === finished.input.threadId);
        assert.deepEqual(messages.filter(message => message.role === 'user').map(message => message.content),
          threadTurns.map(({ prompt }) => prompt));
        assert.deepEqual(messages.filter(message => message.role === 'assistant').map(message => message.id),
          threadTurns.map(({ input }) => input.replyId));
      }
      if (expect.reply) {
        assert.match(assistant.content.trim(), new RegExp(expect.reply, 'i'));
        if (expect.rejectReply) assert.doesNotMatch(assistant.content, new RegExp(expect.rejectReply, 'i'));
      }
    }
  }
  result.evidence.push('Turn ' + turns.length + ' · ' + Object.keys(expect).join(', '));
  assert.ok(item.checks.includes('everyday-work'));
}
