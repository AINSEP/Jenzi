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
  // An app's chat names the app first in the header title's hover text.
  await dock.locator(`.jini-conv-title-button[title^=${JSON.stringify(name + ' - ')}]`).waitFor();
}

async function selectConversation(page, id) {
  await openAssistant(page);
  await page.getByRole('button', { name: 'Chats', exact: true }).click();
  const menu = page.getByTestId('conversation-menu');
  await menu.getByTestId('conversation-select-' + id).click();
  await menu.waitFor({ state: 'hidden' });
  await page.getByTestId('admin-chat-driver-root')
    .and(page.locator('[data-conversation-id="' + id + '"]')).waitFor({ state: 'attached' });
}

export async function beforeEverydayTurn({ page }, turn, turns = []) {
  if (turn.reopenChat !== undefined) await selectConversation(page, turns[turn.reopenChat].input.threadId);
  const dock = turn.newChat || turn.attachment ? await openAssistant(page) : undefined;
  if (turn.newChat) {
    await page.getByRole('button', { name: 'Chats', exact: true }).click();
    await page.getByTestId('conversation-new').click();
  }
  if (turn.attachment) await attachHeading(page, dock, turn.attachment);
}

async function attachHeading(page, dock, heading) {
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
    name: 'heading.txt', mimeType: 'text/plain', buffer: Buffer.from(heading + '\n'),
  });
  assert.ok((await uploaded).ok(), 'The shell refused the text attachment');
  await dock.locator('[data-testid="attachment-chip"][data-attachment-name="heading.txt"]').waitFor();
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

function checkTurnAdmission(turn, completed) {
  if (turn.attachment) assert.equal(completed.input.attachmentRefs?.length, 1, 'The chat omitted the attachment');
  if (turn.review) assert.equal(approvalOffers(completed.events).length, 1, 'Expected one batch review');
  else {
    assert.equal(approvalOffers(completed.events).length, 0, 'Unexpected confirmation');
    assert.ok(!completed.events.some(({ data }) => data.kind === 'approval_request'), 'Unexpected approval request');
  }
}

async function checkFiles(profile, id, expect, target, after) {
  if (!expect.files && !expect.restore) return;
  const expected = expect.restore ? target.files : { ...target.files, ...expect.files };
  const present = Object.fromEntries(Object.entries(expected).filter(([, contents]) => contents !== null));
  assert.deepEqual(after.files, present, 'Saved source differs from the expected file set');
  for (const [path, content] of Object.entries(expected)) {
    const bytes = readFile(diskFile(profile, id, path));
    if (content === null) await assert.rejects(bytes, { code: 'ENOENT' });
    else assert.deepEqual(await bytes, Buffer.from(content), 'Unexpected bytes in ' + path);
  }
}

async function checkAppScope(context, expect, before, completed, id, after) {
  const { call, page } = context;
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
}

async function checkNavigation(frame) {
  await frame.getByRole('link', { name: 'Hours', exact: true }).click();
  await frame.getByRole('heading', { name: 'Opening Hours', exact: true }).waitFor();
  assert.equal(await frame.getByRole('heading', { name: 'Garden Club', exact: true }).count(), 0);
  await frame.getByRole('link', { name: 'Home', exact: true }).click();
  await frame.getByRole('heading', { name: 'Garden Club', exact: true }).waitFor();
  assert.equal(await frame.getByRole('heading', { name: 'Opening Hours', exact: true }).count(), 0);
}

async function checkGuestForm(page, frame, after) {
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

/** How the same few things look and what is painted around them. Tags, bare wrappers and longer lists don't count. */
async function renderedAppearance(page, frame) {
  await frame.getByRole('heading', { level: 1 }).waitFor();
  // A hover or focus style left over from a check is not a change the assistant made.
  await page.mouse.move(0, 0);
  return frame.locator('body').evaluate(body => {
    const document = body.ownerDocument;
    document.activeElement?.blur();
    const still = document.createElement('style');
    still.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }';
    document.head.append(still);
    // Measure each list as one item with fixed words, then put it all back in this same task.
    const items = [...body.querySelectorAll('li, [role="listitem"]')];
    const firsts = items.filter(item => items.find(other => other.parentNode === item.parentNode) === item);
    const extras = items.filter(item => !firsts.includes(item))
      .map(item => ({ item, parent: item.parentNode, next: item.nextSibling }));
    for (const { item } of extras) item.remove();
    const words = [];
    for (const item of firsts) {
      const walker = document.createTreeWalker(item, 4);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) words.push([text, text.nodeValue]);
    }
    for (const [text] of words) text.nodeValue = 'Item';

    const properties = ['color', 'background-color', 'background-image', 'font-family', 'font-size',
      'font-weight', 'text-align', 'border-radius', 'border-color', 'border-style', 'border-width', 'box-shadow',
      'padding', 'margin', 'gap', 'display', 'flex-direction', 'list-style-type', 'text-decoration-line'];
    const look = node => properties.map(property => getComputedStyle(node).getPropertyValue(property)).join('|');
    const sized = node => {
      if (!node) return 'missing';
      const { width, height } = node.getBoundingClientRect();
      return [look(node), Math.round(width), Math.round(height)].join('|');
    };
    const add = [...body.querySelectorAll('button, [role="button"], input[type="submit"]')].find(node =>
      /^add$/i.test((node.getAttribute('aria-label') || node.textContent.trim() || node.value || '').trim()));
    const named = [body.querySelector('h1, [role="heading"][aria-level="1"]'),
      body.querySelector('input:not([type="hidden"]), textarea, [role="textbox"], [contenteditable="true"]'), add];
    // A card or background can sit on any element; a bare wrapper paints nothing.
    const paint = [document.documentElement, body, ...body.querySelectorAll('*')]
      .filter(node => node.getClientRects().length)
      .map(node => {
        const style = getComputedStyle(node);
        const border = style.borderStyle.replaceAll('none', '').trim() !== '';
        const fill = style.backgroundColor === 'rgba(0, 0, 0, 0)' ? '' : style.backgroundColor;
        const image = style.backgroundImage === 'none' ? '' : style.backgroundImage;
        const shadow = style.boxShadow === 'none' ? '' : style.boxShadow;
        const edge = border ? [style.borderWidth, style.borderStyle, style.borderColor].join(' ') : '';
        return fill || image || shadow || edge ? [fill, image, shadow, edge].join('|') : '';
      });
    const appearance = [look(body), ...named.map(sized), ...firsts.map(sized), ...[...new Set(paint)].sort()];

    for (const [text, value] of words) text.nodeValue = value;
    for (const { item, parent, next } of extras.reverse()) parent.insertBefore(item, next);
    still.remove();
    return appearance;
  });
}

async function checkAppearance(page, frame, expect, completed, turns) {
  if (!expect.captureAppearance && !expect.changedAppearance) return;
  const appearance = await renderedAppearance(page, frame);
  if (expect.captureAppearance) completed.appearance = appearance;
  if (expect.changedAppearance) {
    const baseline = turns.at(-2).appearance;
    assert.ok(baseline, 'Missing rendered baseline');
    assert.notDeepEqual(appearance, baseline, 'Expected a visible change in Preview');
  }
}

async function checkPreview(context, expect, id, after, completed, turns) {
  const { page, call } = context;
  const checks = [expect.heading, expect.navigation, expect.add, expect.form, expect.persistedGuest,
    expect.total !== undefined, expect.captureAppearance, expect.changedAppearance];
  if (!checks.some(Boolean)) return;
  const previewId = id ?? (await call('apps.list', {}))[0].id;
  const frame = await preview(context, previewId);
  if (expect.heading) await frame.getByRole('heading', { name: expect.heading, exact: true }).waitFor();
  if (expect.navigation) await checkNavigation(frame);
  if (expect.add) await addItem(frame);
  if (expect.form) await checkGuestForm(page, frame, after);
  if (expect.persistedGuest) await frame.getByText('Rowan Birch', { exact: true }).waitFor();
  // Measured after items are added, so list and card styles are on screen to compare.
  await checkAppearance(page, frame, expect, completed, turns);
  if (expect.total !== undefined) {
    await frame.getByRole('button', { name: 'Add one', exact: true }).click();
    await frame.getByRole('button', { name: 'Add one', exact: true }).click();
    await frame.getByText('Total: ' + expect.total, { exact: true }).waitFor();
  }
}

function checkThreadIds(expect, historyTurns) {
  const threadIds = historyTurns.map(({ input }) => input.threadId);
  assert.ok(threadIds.every(Boolean), 'Missing saved thread ID');
  if (expect.separatePattern) {
    const firstIndices = threadIds.map(id => threadIds.indexOf(id));
    assert.deepEqual(firstIndices, expect.separatePattern, 'Unexpected routing between chats');
  } else if (expect.history === 'separate') {
    assert.equal(new Set(threadIds).size, historyTurns.length);
  }
  if (expect.history === 'resumed') assert.equal(new Set(threadIds).size, 1);
}

function checkSavedThread(messages, historyTurns, finished) {
  const threadTurns = historyTurns.filter(other => other.input.threadId === finished.input.threadId);
  assert.deepEqual(messages.filter(message => message.role === 'user').map(message => message.content),
    threadTurns.map(({ prompt }) => prompt));
  assert.deepEqual(messages.filter(message => message.role === 'assistant').map(message => message.id),
    threadTurns.map(({ input }) => input.replyId));
}

async function checkSavedReplies({ page, call }, expect, id, completed, turns) {
  if (!expect.history && !expect.reply) return;
  const historyTurns = expect.history ? turns : [completed];
  checkThreadIds(expect, historyTurns);
  await page.reload();
  for (const finished of historyTurns) {
    const messages = await call('chat.messages', { appId: id, id: finished.input.threadId });
    const assistant = messages.find(message => message.id === finished.input.replyId);
    assert.equal(assistant?.runStatus, finished === turns[0] && expect.history === 'resumed' ? 'canceled' : 'succeeded');
    if (expect.history) checkSavedThread(messages, historyTurns, finished);
    if (finished === completed) checkReply(assistant.content, expect);
  }
}

export function checkReply(content, expect) {
  if (!expect.reply) return;
  assert.match(content.trim(), new RegExp(expect.reply, 'i'));
  if (expect.rejectReply) assert.doesNotMatch(content, new RegExp(expect.rejectReply, 'i'));
}

export function checkTurnTools(expect, completed) {
  if (!expect.tools && !expect.forbidTools) return;
  const calls = completed.runs.flatMap(run => run.tools);
  if (expect.forbidTools) {
    assert.ok(!calls.some(call => expect.forbidTools.includes(call.name)),
      'The assistant was asked not to use: ' + expect.forbidTools.join(', '));
  }
  if (!expect.tools) return;
  assert.ok(calls.some(call => !call.is_error && expect.tools.includes(call.name)),
    'Expected assistant tool on this turn: ' + expect.tools.join(' or '));
}

function checkRecallContext({ recall }, { input }) {
  if (!recall) return;
  assert.ok(input.prompt.includes(recall.fact), 'The recalled fact is missing from this chat’s prompt');
  assert.ok(!input.prompt.includes(recall.other), 'The other chat’s fact leaked into this chat’s prompt');
}

export async function checkEverydayTurn(context, before, completed, turns, turn) {
  const { call, item, profile, result } = context;
  const { expect } = turn;
  checkTurnAdmission(turn, completed);
  if (!expect) return;
  checkTurnTools(expect, completed);
  checkRecallContext(expect, completed);
  const target = expect.target ? before.other : before;
  const id = target?.id;
  const after = id && await call('workspace.read_source', { id });
  await checkFiles(profile, id, expect, target, after);
  if (expect.edited) {
    const baseline = expect.edited === 'previous' ? turns.at(-2).source : target;
    assert.ok(!isDeepStrictEqual(after.files, baseline.files), 'Expected an actual source edit');
  }
  if (expect.capture) completed.source = after;
  await checkAppScope(context, expect, before, completed, id, after);
  await checkPreview(context, expect, id, after, completed, turns);
  if (expect.backend) {
    const status = await call('workspace.backend_status', { id });
    assert.equal(status.state, expect.backend);
  }
  await checkSavedReplies(context, expect, id, completed, turns);
  result.evidence.push('Turn ' + turns.length + ' · ' + Object.keys(expect).join(', '));
  assert.ok(item.checks.includes('everyday-work'));
}
