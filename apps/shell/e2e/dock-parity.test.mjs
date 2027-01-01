import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { copyFile, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { buildCodexArgs } from '@jini-ai/agent-runtime';
import { startShell } from '../server/start.mjs';
import { launchOptions } from '../src/shared/engine-policy.ts';
import { unseal } from './action-fixture.mjs';
import { parseEvents } from './shell-tools.mjs';
import { setPermissions } from './fixtures/agent-permissions.mjs';
import { sandboxShell } from './sandbox-shell.mjs';

import { newCase } from './browser.mjs';
const out = process.env.JENZI_E2E_SCREENSHOTS;
const screenshot = (page, name) => out && page.screenshot({ path: join(out, name + '.png') });
const scratch = await mkdtemp(join(tmpdir(), 'jenzi-dock-e2e-'));
const chosen = join(scratch, 'Chosen folder');
const launches = join(scratch, 'launches.jsonl');
// The launcher appends rows while tests poll, so only parse lines that already end in a newline.
const logRows = async () => (await readFile(launches, 'utf8').catch(() => '')).split('\n').slice(0, -1).filter(Boolean).map(JSON.parse);
const longTitle = 'The longest migration title you can imagine';
const hint = /PNG, JPEG, GIF, WebP, PDF or UTF-8 text\./;
const repoLocal = process.env.JENZI_E2E_REPO_LOCAL === '1';
let shell, isolated;
before(async () => {
  const port = Number(process.env.JENZI_PORT ?? '5418');
  assert.ok((port >= 5411 && port <= 5419) || (port >= 5421 && port <= 5429), 'Use an isolated test port.');
  if (repoLocal) assert.ok(port >= 5421 && port <= 5429, 'Use the alternative range for repo-local dock parity.');
  isolated = repoLocal ? await sandboxShell(scratch) : undefined;
  const repoRoot = repoLocal ? join(scratch, 'fixture-repo') : undefined;
  if (repoRoot) await mkdir(repoRoot);
  process.env.JENZI_PORT = String(port);
  process.env.JENZI_SHELL_DATA_DIR = join(scratch, 'profile');
  await mkdir(chosen);
  const bin = join(scratch, 'bin');
  await mkdir(bin);
  const fixture = await readFile(new URL('./fixtures/claude.mjs', import.meta.url), 'utf8');
  await writeFile(join(bin, 'claude'), fixture.replace(/'__LAUNCH_LOG__'/, JSON.stringify(launches)), { mode: 0o700 });
  await copyFile(new URL('./fixtures/claude-live.mjs', import.meta.url), join(bin, 'claude-live.mjs'));
  process.env.PATH = bin + ':' + process.env.PATH;
  if (out) await mkdir(out, { recursive: true });
  const host = process.env.JENZI_DOCK_E2E_IPV6 ? '::1' : '127.0.0.1';
  shell = await startShell({ host, repoRoot, folderPicker: { available: true, pick: async () => chosen } });
});
after(async () => {
  await shell?.close();
  const profileHash = createHash('sha256').update(join(scratch, 'profile')).digest('hex').slice(0, 24);
  await rm(join(homedir(), '.jenzi-agent-' + profileHash), { recursive: true, force: true });
  isolated?.restore();
  await unseal(scratch);
  await rm(scratch, { recursive: true, force: true });
});

async function call(tool, input, { accept = 'application/json' } = {}) {
  return fetch(shell.url + '/api/tools/call', {
    method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json', accept, 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ tool, input }),
  });
}
const dock = (page) => page.getByRole('complementary', { name: 'Assistant' });
const header = (page) => dock(page).locator('.jini-chat-pane__title');
const active = (page) => page.getByTestId('admin-chat-driver-root').getAttribute('data-conversation-id');
const visible = (locator) => locator.waitFor({ state: 'visible', timeout: 3500 });
const hidden = (locator) => locator.waitFor({ state: 'hidden', timeout: 3500 });
const history = (page) => dock(page).getByRole('button', { name: 'Chats', exact: true });
const openChats = async (page) => {
  await history(page).click({ timeout: 3500 });
  await visible(page.getByTestId('conversation-menu'));
};
const newChat = async (page) => {
  await openChats(page);
  await page.getByTestId('conversation-new').click();
};
async function workspace(t, { name = 'Dock workspace', messages, viewport = { width: 1440, height: 900 },
  sharedContext, setupPage, navigation } = {}) {
  const response = await call('apps.create', { name });
  assert.equal(response.status, 200);
  const { id } = await response.json();
  const legacyId = randomUUID();
  const context = sharedContext ?? await newCase({ viewport, reducedMotion: 'reduce' });
  if (!sharedContext) {
    t.after(() => context.close());
    await bindShellSession(context, shell);
  }
  if (messages) {
    const prep = await context.newPage();
    await prep.goto(shell.url, navigation);
    await prep.evaluate(({ app, id, items }) => {
      localStorage.setItem('jenzi-thread:' + app, JSON.stringify(id));
      localStorage.setItem('jenzi-chat:' + app, JSON.stringify({ open: true, messages: items }));
    }, { app: id, id: legacyId, items: messages });
    await prep.close();
  }
  const page = await context.newPage();
  await setupPage?.(page);
  await page.goto(shell.url + '/workspace?app=' + id, navigation);
  await page.getByRole('heading', { level: 1, name, exact: true }).waitFor({ timeout: navigation?.timeout ?? 3500 });
  // Open the dock from the top bar without leaving the workspace.
  if (!await dock(page).isVisible()) await page.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await visible(dock(page).locator('textarea.jini-composer-input'));
  return { page, id, legacyId };
}
const user = (content) => ({ id: randomUUID(), role: 'user', content });
const assistant = (content) => ({ id: randomUUID(), role: 'assistant', content, runStatus: 'succeeded' });
async function send(page, message) {
  await dock(page).locator('textarea.jini-composer-input').fill(message);
  const request = page.waitForRequest(req => req.url().endsWith('/api/tools/call') && req.postDataJSON()?.tool === 'agent.reply.start', { timeout: 10_000 });
  await dock(page).getByRole('button', { name: 'Send', exact: true }).click({ timeout: 12_000 });
  return (await request).postDataJSON().input;
}
async function until(read, predicate, label, attempts = 100) {
  for (let i = 0; i < attempts; i++) {
    const result = await read();
    if (predicate(result)) return result;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail(label);
}

const fixtureAgents = [
  { id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok', supportsSubagents: true,
    supportsNativeToolAccess: true, models: [{ id: 'claude-sonnet-fixture', label: 'Fixture Sonnet' }] },
  { id: 'codex', name: 'Codex', available: true, authStatus: 'ok', supportsSubagents: false,
    supportsNativeToolAccess: true, models: [{ id: 'codex-fixture', label: 'Fixture Codex' }] },
];
function stubInventory(page) {
  return page.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
    ? route.fulfill({ json: fixtureAgents }) : route.fallback());
}

const executionPath = '/api/ai-providers/settings';
const executionSettings = (page, agentId) => page.waitForResponse(response =>
  response.ok() && response.url().endsWith(executionPath) && (agentId === undefined
    ? response.request().method() === 'GET'
    : response.request().postDataJSON()?.next?.localCli?.agentId === agentId));

async function preserveExecutionSettings(t) {
  const url = shell.url + executionPath;
  const headers = { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' };
  async function read() {
    const response = await fetch(url, { headers });
    assert.equal(response.status, 200);
    return response.json();
  }
  const next = await read();
  // The file shares one shell. Don't leave the profile on Codex for the Claude fixtures below.
  t.after(async () => {
    const previous = await read();
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ next, previous }) });
    assert.equal(response.status, 200);
    await response.json();
  });
}

/** Jini ignores a mouse press on Stop for half a second after Send, so a double-click can't cancel the reply.
 * The keyboard has no such wait. */
const stopByKeyboard = page => dock(page).getByRole('button', { name: 'Stop run', exact: true }).press('Enter');

async function enqueue(page, message) {
  await visible(dock(page).getByRole('button', { name: 'Stop run', exact: true }));
  await dock(page).locator('textarea.jini-composer-input').fill(message);
  await dock(page).getByRole('button', { name: 'Send', exact: true }).click();
  await visible(dock(page).getByTestId('chat-pane-queued').getByText(message, { exact: true }));
}

async function waitForQueueRecovery(page) {
  await dock(page).getByRole('button', { name: 'Retry turn', exact: true }).waitFor({ timeout: 15_000 });
  await visible(dock(page).getByRole('button', { name: 'Continue queue', exact: true }));
}

test('a stopped dock queue survives reload and waits for an explicit send', { timeout: 60_000 }, async t => {
  const { page, id } = await workspace(t);
  const waiting = 'Queued after Stop';
  const first = await send(page, 'Fixture watchdog idle');
  await enqueue(page, waiting);
  await until(logRows, rows => rows.some(row => row.watchdog === 'idle'), 'The queued turn did not reach the scripted engine');
  const [stopped] = await Promise.all([
    page.waitForResponse(response => response.request().postDataJSON()?.tool === 'agent.reply.stop', { timeout: 15_000 }),
    stopByKeyboard(page),
  ]);
  assert.equal(stopped.status(), 200);
  await waitForQueueRecovery(page);

  await page.reload();
  const restored = dock(page).getByTestId('chat-pane-queued');
  await visible(restored.getByText(waiting, { exact: true }));
  await visible(restored.getByText('Restored — send manually', { exact: true }));
  const saved = await call('chat.messages', { appId: id, id: first.threadId }).then(r => r.json());
  assert.ok(!saved.some(message => message.content === waiting));
  const next = page.waitForRequest(request => request.postDataJSON()?.tool === 'agent.reply.start');
  await restored.getByRole('button', { name: 'Send now', exact: true }).click();
  assert.equal((await next).postDataJSON().input.message, waiting);
});

test('a message sent while Stop is being confirmed goes out with the stopped request', { timeout: 60_000 }, async t => {
  const { page } = await workspace(t);
  const release = Promise.withResolvers();
  await page.route('**/api/tools/call', async route => {
    if (route.request().postDataJSON()?.tool === 'agent.reply.stop') await release.promise;
    await route.fallback();
  });
  await send(page, 'Fixture watchdog idle');
  await stopByKeyboard(page);
  const next = page.waitForRequest(request => request.postDataJSON()?.tool === 'agent.reply.start');
  const waiting = 'Make it blue instead';
  try {
    await enqueue(page, waiting);
  } finally { release.resolve(); }
  const { message, prompt } = (await next).postDataJSON().input;
  assert.equal(message, waiting);
  assert.ok(prompt.includes('Fixture watchdog idle'));
});

test('A very long chat message is sent whole, with the prior chat', { timeout: 180_000 }, async t => {
  const { page } = await workspace(t, {
    messages: [user('Earlier question'), assistant('Earlier reply. '.repeat(600))],
    setupPage: stubInventory,
    navigation: { waitUntil: 'domcontentloaded', timeout: 90_000 },
  });
  await dock(page).locator('.jini-message-content').getByText('Earlier question', { exact: true }).waitFor();
  const message = 'First line' + '\n'.repeat(63_000) + 'Last line';
  // Set the native textarea value once, as a large paste does, without synthesizing thousands of key events.
  await dock(page).locator('textarea.jini-composer-input').evaluate((field, value) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, value);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
  }, message);
  const started = page.waitForResponse(response => response.request().postDataJSON()?.tool === 'agent.reply.start');
  await dock(page).getByRole('button', { name: 'Send', exact: true }).click();
  const response = await started;
  const { id, prompt, threadId } = response.request().postDataJSON().input;
  assert.ok(prompt.endsWith(message), 'Keep the exact text of the current message');
  assert.ok(prompt.includes('Earlier question'), 'Keep the prior chat alongside a long message');
  assert.equal(response.status(), 202);
  const { runId } = await response.json();
  const stream = await call('agent.reply.follow', { id, runId, threadId }, { accept: 'text/event-stream' });
  assert.equal(stream.status, 200);
  const events = parseEvents(await stream.text());
  assert.equal(events.some(({ kind, data }) => kind === 'agent' && data.code === 'jenzi_history_omitted'), false);
});

test('a failed dock reply offers queue recovery and continues with the queued prompt', { timeout: 60_000 }, async t => {
  const { page } = await workspace(t);
  await send(page, 'Fixture queue failure.');
  const waiting = 'Queued after failure';
  await enqueue(page, waiting);
  await waitForQueueRecovery(page);
  const next = page.waitForRequest(request => request.postDataJSON()?.tool === 'agent.reply.start');
  await dock(page).getByRole('button', { name: 'Continue queue', exact: true }).click();
  const { message, prompt } = (await next).postDataJSON().input;
  assert.equal(message, waiting);
  assert.ok(!prompt.includes('Fixture queue failure.'));
});

test('the dock keeps tool-only builds active past three minutes, but ends idle, disconnected and stopped builds', { timeout: 285_000 }, async t => {
  const active = await workspace(t, { name: 'Active checkpoints', setupPage: stubInventory });
  const idle = await workspace(t, { name: 'Idle engine', setupPage: stubInventory });
  const disconnected = await workspace(t, { name: 'Disconnected engine', setupPage: stubInventory });
  const stop = page => dock(page).getByRole('button', { name: 'Stop run', exact: true });
  const completed = (page, status) => dock(page).locator(`[data-run-status="${status}"]`).waitFor({ timeout: 240_000 });
  const first = Date.now();
  await send(active.page, 'Fixture watchdog active');
  await visible(stop(active.page));
  await until(logRows, rows => rows.some(r => r.watchdog === 'first'), 'First checkpoint was never written', 350);
  await send(idle.page, 'Fixture watchdog idle');
  await send(disconnected.page, 'Fixture watchdog disconnect');
  await completed(disconnected.page, 'failed');

  const progress = dock(active.page).locator('.jini-chat-pane').getByText(/Write|web\/src\/main\.jsx/).first();
  await progress.waitFor({ state: 'visible', timeout: 12_000 });
  const ended = Promise.race(['failed', 'succeeded', 'canceled'].map(status => completed(active.page, status)
    .then(() => ({ body: status }), error => ({ body: String(error) }))));
  let settled = false;
  const second = (async () => {
    while (!settled && Date.now() - first < 240_000) {
      const row = (await logRows()).find(r => r.watchdog === 'second');
      if (row) return { row };
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    return { body: 'Timed out waiting for the second checkpoint' };
  })();
  const result = await Promise.race([ended, second]);
  settled = true;
  assert.ok(result.row, 'Active turn ended before checkpoint two: ' + result.body?.slice(-600));
  assert.ok(result.row.at - first > 180_000, 'Second checkpoint did not cross three minutes');
  await stop(active.page).click({ timeout: 5000 });
  await hidden(stop(active.page));
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  await until(() => alive(result.row.pid), living => !living, 'Stop left the engine running');
  await completed(idle.page, 'failed');
  assert.equal((await logRows()).some(row => row.watchdog === 'too-late'), false);
  const saved = await (await call('workspace.read_source', { id: active.id })).json();
  assert.ok(saved.files['web/src/main.jsx'] && saved.files['web/src/checkpoint.js'], 'Both checkpoints should be saved in the workspace');
  // Reopen the saved workspace after Stop settles and its final native edits are captured.
  await active.page.reload();
  await visible(active.page.getByRole('heading', { name: 'Active checkpoints', level: 1 }));
  await newChat(active.page);
  await send(active.page, 'Fixture watchdog continue');
  const rows = await until(logRows, rows => rows.some(row => row.watchdog === 'continued'), 'Follow-up did not run');
  assert.equal(rows.find(row => row.watchdog === 'continued').hasBoth, true, 'Stopping the engine lost the saved checkpoints');
  await hidden(stop(active.page));
});

test('a form built on a blank React workspace submits by click and Enter in the actual sandbox', { timeout: 65_000 }, async t => {
  const { page, id } = await workspace(t, { name: 'Plain form', setupPage: stubInventory });
  const source = `
    import {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    function Form() {
      const [values,setValues] = useState(() => JSON.parse(localStorage.getItem('form') ?? '[]'));
      const [draft,setDraft] = useState('');
      const [invalid,setInvalid] = useState(false);
      return <main><h1>Signup fixture</h1><form onSubmit={event => {
        event.preventDefault();
        const next = [...values,draft];
        localStorage.setItem('form',JSON.stringify(next));
        setValues(next); setDraft(''); setInvalid(false);
      }}>
        <label htmlFor="email">Email</label>
        <input id="email" type="email" required value={draft} onChange={event => {setDraft(event.target.value);setInvalid(false);}}
          onInvalid={() => setInvalid(true)} aria-invalid={invalid}/>
        <button type="submit">Sign up</button>
      </form><ul>{values.map(email=><li key={email}>{email}</li>)}</ul></main>;
    }
    createRoot(document.getElementById('root')).render(<Form/>);
  `;
  const steps = [
    { toolId: 'workspace.read', input: {}, read: true, target: 'form-read' },
    { toolId: 'workspace.write_files', input: { files: { 'web/src/main.jsx': source } }, target: 'form-write' },
  ];
  await send(page, 'Build a signup form with normal React submission and native email validation. Fixture tool calls '
    + Buffer.from(JSON.stringify(steps)).toString('base64url'));
  const rows = await until(logRows, rows => rows.some(row => row.target === 'form-write' || row.fixtureError),
    'The scripted engine did not report a form write', 350);
  const write = rows.find(row => row.target === 'form-write');
  assert.ok(write && !write.result.isError, `The scripted engine did not write a form: ${JSON.stringify(write?.result ?? rows.find(row => row.fixtureError))}`);
  const messages = [];
  page.on('console', msg => { if (/form submission|sandbox|form-action/i.test(msg.text())) messages.push(msg.text()); });
  await page.goto(shell.url + '/live-preview?app=' + id);
  const preview = page.frameLocator('iframe[title="React app preview"]');
  const email = preview.getByRole('textbox', { name: 'Email' });
  const signup = preview.getByRole('button', { name: 'Sign up' });
  await email.fill('click@example.test');
  await signup.click();
  const first = preview.getByRole('listitem').filter({ hasText: 'click@example.test' });
  await first.waitFor({ state: 'visible', timeout: 2_000 }).catch(() =>
    assert.fail('A normal React submit did not save the clicked signup. Browser: ' + messages.join(' | ')));
  await email.fill('invalid-address');
  await signup.click();
  assert.equal(await email.getAttribute('aria-invalid'), 'true');
  assert.equal(await preview.getByRole('listitem').count(), 1);
  await email.fill('enter@example.test');
  await email.press('Enter');
  const second = preview.getByRole('listitem').filter({ hasText: 'enter@example.test' });
  await visible(second);
  assert.equal(await email.evaluate(() => {
    try { return !!parent.document; } catch { return false; }
  }), false, 'Allowing form events must not grant the frame access to the shell');
  assert.match(await preview.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), /form-action 'none'/);
  assert.match(await preview.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), /media-src data: blob: https:;/);
  await page.reload();
  await visible(first);
  await visible(second);
});

test('a reloaded workspace uses the owner’s latest engine without changing its chat thread', { timeout: 55_000 }, async t => {
  await preserveExecutionSettings(t);
  const sharedContext = await newCase();
  await bindShellSession(sharedContext, shell);
  t.after(() => sharedContext.close());
  if (repoLocal) await sharedContext.route('**/*', route => new URL(route.request().url()).origin === shell.url ? route.fallback() : route.abort());
  const setupPage = async page => {
    await stubInventory(page);
    await page.route('**/api/tools/call', route => {
      const tool = route.request().postDataJSON()?.tool;
      if (tool === 'agent.reply.start') return route.fulfill({ status: 202, json: { runId: randomUUID(), status: 'queued' } });
      if (tool === 'agent.reply.follow') return route.fulfill({ contentType: 'text/event-stream',
        body: 'id: 1\nevent: agent\ndata: {"kind":"text","text":"Fixture finished."}\n\nid: 2\nevent: end\ndata: {"status":"succeeded"}\n\n' });
      return route.fallback();
    });
  };
  const a = await workspace(t, { name: 'Engine A', sharedContext, setupPage });
  const b = await workspace(t, { name: 'Engine B', sharedContext, setupPage });
  const picker = page => dock(page).getByRole('button', { name: 'Choose agent' });
  async function choose(page, name) {
    await picker(page).click();
    await page.getByRole('radio', { name }).click();
    if (await picker(page).getAttribute('aria-expanded') === 'true') await picker(page).click();
  }
  await choose(a.page, /Claude Code/);
  const first = await send(a.page, 'First task in A');
  assert.equal(first.selection.agentId, 'claude');
  const saveB = executionSettings(b.page, 'codex');
  void saveB.catch(() => {});
  await choose(b.page, /Codex/);
  assert.equal((await send(b.page, 'First task in B')).selection.agentId, 'codex');
  await saveB;
  const readyA = executionSettings(a.page);
  void readyA.catch(() => {});
  await a.page.reload();
  const persistedA = await (await readyA).json();
  assert.equal(persistedA.localCli.agentId, 'codex', 'Workspace A must load the owner’s saved engine');
  await visible(a.page.getByRole('heading', { name: 'Engine A', level: 1 }));
  const next = await send(a.page, 'Follow up in A after reloading').catch(async error => {
    t.diagnostic((await dock(a.page).getByRole('alert').allTextContents()).join(' '));
    throw error;
  });
  assert.equal(next.selection.agentId, 'codex', 'The follow-up must use the owner’s saved engine');
  assert.ok(first.threadId);
  assert.equal(next.threadId, first.threadId);
  const readyB = executionSettings(b.page);
  void readyB.catch(() => {});
  await b.page.reload();
  await readyB;
  await visible(b.page.getByRole('heading', { name: 'Engine B', level: 1 }));
  assert.equal((await send(b.page, 'Follow up in B after reloading')).selection.agentId, 'codex');
});

test('a reloaded workspace dock shows the owner’s saved local CLI engine', { timeout: 60_000 }, async t => {
  await preserveExecutionSettings(t);
  const context = await newCase();
  await bindShellSession(context, shell);
  t.after(() => context.close());
  if (repoLocal) await context.route('**/*', route => new URL(route.request().url()).origin === shell.url ? route.fallback() : route.abort());
  const ready = new Map();
  const setupPage = async page => {
    await stubInventory(page);
    const loaded = executionSettings(page);
    void loaded.catch(() => {});
    ready.set(page, loaded);
  };
  const a = await workspace(t, { name: 'Engine owner A', sharedContext: context, setupPage });
  const b = await workspace(t, { name: 'Engine owner B', sharedContext: context, setupPage });
  await Promise.all([ready.get(a.page), ready.get(b.page)]);
  const picker = page => dock(page).getByRole('button', { name: 'Choose agent' });
  await picker(a.page).click();
  await visible(a.page.getByRole('radio', { name: /Claude Code/, checked: true }));
  const saveB = executionSettings(b.page, 'codex');
  void saveB.catch(() => {});
  await picker(b.page).click();
  await b.page.getByRole('radio', { name: /Codex/ }).click();
  await saveB;
  const readyA = executionSettings(a.page);
  void readyA.catch(() => {});
  await a.page.reload();
  await readyA;
  await picker(a.page).click();
  const selected = a.page.getByRole('radio', { name: /Claude Code|Codex/, checked: true });
  await selected.waitFor({ timeout: 6000 });
  const chosen = await selected.getAttribute('aria-label');
  assert.match(chosen, /Codex/, 'Workspace A must show the engine the owner saved in Workspace B');
});

test('attachment limits are available on the control and repeated on refusal', async (t) => {
  const { page } = await workspace(t);
  const attach = dock(page).locator('button').and(page.getByRole('button', { name: 'Attach files', exact: true }));
  await visible(attach);
  assert.match(await attach.getAttribute('title'), hint);
  const description = await attach.getAttribute('aria-describedby');
  assert.ok(description);
  assert.match(await page.locator('[id="' + description + '"]').textContent(), hint);
  const refusal = dock(page).getByRole('alert').getByText(hint);
  await hidden(refusal);
  await page.getByTestId('composer-attachment-input').setInputFiles({
    // Owner 2026-12-16: text and PDFs pass; only binary files the engine cannot read are refused.
    name: 'archive.zip', mimeType: 'application/zip', buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0xff, 0]),
  });
  await visible(refusal);
});

test('folder picker stages a directory and delivers it with the turn', async (t) => {
  const { page, id } = await workspace(t);
  const picker = dock(page).getByRole('button', { name: 'Choose a folder' });
  await visible(picker);
  await picker.click();
  await visible(dock(page).locator('.jini-folder-chips__name').filter({ hasText: 'Chosen folder' }));
  await screenshot(page, '03-folder');
  const input = await send(page, 'Inspect the chosen directory.');
  assert.deepEqual(input.folders, [chosen]);
  const rows = await until(logRows, rows => rows.some(row => row.args?.includes(chosen)), 'Folder did not reach native launch arguments');
  const launched = rows.find(row => row.args?.includes(chosen));
  assert.equal(launched.args[launched.args.indexOf('--add-dir') + 1], chosen);
  assert.equal(launched.cwd, await realpath(join(scratch, 'profile', id, 'files')), 'Attaching a folder must not change the project cwd');
  assert.equal((await call('folders.validate', { path: chosen })).status, 200);
  await writeFile(join(chosen, 'not-a-directory.txt'), 'scratch contents');
  for (const path of ['relative/path', join(chosen, 'not-a-directory.txt'), join(chosen, 'missing')]) {
    assert.equal((await call('folders.validate', { path })).status, 400);
  }
});

test('folder validation rejects existing paths with ASCII controls and preserves Unicode names', async () => {
  const unicode = join(chosen, 'Projet café 資料 🚀');
  await mkdir(unicode, { recursive: true });
  const accepted = await call('folders.validate', { path: unicode });
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), { path: unicode });
  // These directories exist on the CI filesystem. A missing directory would also be refused.
  for (const code of [1, 9, 10, 31, 127]) {
    const path = join(chosen, 'before' + String.fromCharCode(code) + 'after');
    await mkdir(path, { recursive: true });
    const refused = await call('folders.validate', { path });
    assert.equal(refused.status, 400, 'Control code ' + code);
    assert.deepEqual(await refused.json(), { error: 'Choose an existing folder on this computer.' });
  }
});

test('browser folder drop offers the path fallback without uploading directory entries', async (t) => {
  const { page } = await workspace(t);
  const uploads = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/attachments') uploads.push(request.url());
  });
  await dock(page).locator('textarea.jini-composer-input').evaluate(el => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([], 'Local directory'));
    // Chromium may supply a fresh DataTransferItem wrapper on each read. Mock the native
    // directory entry at the prototype, not at one transient wrapper.
    const prototype = Object.getPrototypeOf(dataTransfer.items[0]);
    const original = Object.getOwnPropertyDescriptor(prototype, 'webkitGetAsEntry');
    Object.defineProperty(prototype, 'webkitGetAsEntry', {
      configurable: true, value: () => ({ isDirectory: true, name: 'Local directory' }),
    });
    try { el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer })); }
    finally { Object.defineProperty(prototype, 'webkitGetAsEntry', original); }
  });
  await visible(dock(page).getByText(/paste.*path|folder.s path/i).first());
  assert.deepEqual(uploads, []);
  await screenshot(page, '11-browser-folder-drop');
});

test('history migrates the old chat and selects, renames, deletes without overwriting it', async (t) => {
  const { page, id, legacyId } = await workspace(t, { messages: [user('A legacy conversation'), assistant('Migrated answer')] });
  await visible(dock(page).getByText('Migrated answer'));
  await openChats(page);
  await visible(page.getByTestId('conversation-select-' + legacyId));
  await page.getByTestId('conversation-new').click();
  const freshId = await until(() => active(page), id => id && id !== legacyId, 'New did not switch threads');
  await openChats(page);
  await page.getByTestId('conversation-rename-button-' + legacyId).click();
  await page.getByTestId('conversation-rename-' + legacyId).fill('Renamed legacy');
  await page.getByTestId('conversation-rename-' + legacyId).press('Enter');
  await visible(page.getByTestId('conversation-select-' + legacyId).getByText('Renamed legacy'));
  await screenshot(page, '02-chat-history');
  await page.getByTestId('conversation-select-' + legacyId).click();
  await visible(dock(page).getByText('Migrated answer'));
  await page.reload();
  await visible(dock(page).getByText('Migrated answer'));
  assert.equal(await active(page), legacyId);
  await openChats(page);
  const unsent = `jenzi:queue:v1:${id}:${freshId}`;
  await page.evaluate(key => localStorage.setItem(key, '[]'), unsent);
  await page.getByTestId('conversation-actions-' + freshId).click();
  await page.getByTestId('conversation-delete-' + freshId).click();
  const dialog = page.getByRole('dialog');
  await visible(dialog);
  await dialog.getByRole('button', { name: 'Delete conversation', exact: true }).click();
  await hidden(page.getByTestId('conversation-item-' + freshId));
  // The row can leave the screen before the server's answer arrives, and only then are the unsent messages dropped.
  await until(() => page.evaluate(key => localStorage.getItem(key), unsent), value => value === null, 'Deleting the chat kept its unsent messages');
  assert.equal(await active(page), legacyId);
  const other = await call('apps.create', { name: 'Unrelated project' }).then(r => r.json());
  await page.goto(shell.url + '/workspace?app=' + other.id);
  await visible(page.getByRole('heading', { level: 1, name: 'Unrelated project' }));
  await openChats(page);
  assert.equal(await page.getByTestId('conversation-item-' + legacyId).count(), 0);
  for (const appId of [other.id, undefined]) {
    assert.deepEqual(await call('chat.messages', { appId, id: legacyId }).then(r => r.json()), []);
    assert.equal((await call('chat.save', { appId, id: legacyId, message: user('Other scope write') })).status, 400);
    await call('chat.rename', { appId, id: legacyId, title: 'Other scope rename' });
    assert.equal((await call('chat.delete', { appId, id: legacyId })).status, 200);
  }
  const preserved = (await call('chat.list', { appId: id }).then(r => r.json())).find(({ id }) => id === legacyId);
  assert.equal(preserved.title, 'Renamed legacy');
  assert.equal(preserved.messageCount, 2);
});

test('the chat header creates a second app chat and history restores both after reload', async t => {
  const { page, id, legacyId } = await workspace(t, { name: 'Garden', messages: [user('Plan'), assistant('Earlier design')] });
  await visible(dock(page).getByText('Earlier design', { exact: true }));
  await dock(page).getByRole('button', { name: 'New chat', exact: true }).click();
  const second = await until(() => active(page), value => value && value !== legacyId, 'Second conversation did not open');
  await hidden(dock(page).getByText('Earlier design', { exact: true }));
  const saved = await call('chat.save', { appId: id, id: second, message: user('Second plan') });
  assert.equal(saved.status, 200);
  await page.reload();
  await visible(dock(page).locator('.jini-message-user').getByText('Second plan', { exact: true }));
  assert.equal(await active(page), second);
  await openChats(page);
  await visible(page.getByTestId('conversation-select-' + second));
  await page.getByTestId('conversation-select-' + legacyId).click();
  await visible(dock(page).getByText('Earlier design', { exact: true }));
  await page.reload();
  await visible(dock(page).getByText('Earlier design', { exact: true }));
  assert.equal(await active(page), legacyId);
  assert.deepEqual((await call('chat.messages', { appId: id, id: second }).then(r => r.json())).map(row => row.content), ['Second plan']);
});

test('a scripted file citation opens the exact app and inclusive lines without browsing a file URL', { timeout: 60_000 }, async t => {
  const { page, id } = await workspace(t);
  const path = 'web/src/main.jsx';
  const lines = ["import { createRoot } from 'react-dom/client';", "const title = 'Target';",
    "const root = createRoot(document.getElementById('root'));", 'root.render(<h1>{title}</h1>);'];
  const steps = [{ toolId: 'workspace.write_files', input: { files: { [path]: lines.join('\n') } }, target: 'cited-file' }];
  const links = page.waitForResponse(response => response.request().method() === 'POST' &&
    response.request().postDataJSON()?.tool === 'chat.file_links');
  void links.catch(() => {});
  await send(page, 'Fixture cite workspace lines. Fixture tool calls ' + Buffer.from(JSON.stringify(steps)).toString('base64url'));
  const chip = dock(page).getByRole('button', { name: 'main.jsx · lines 2–3', exact: true });
  await chip.waitFor({ timeout: 25_000 });
  assert.deepEqual(await (await links).json(), [{ path, start: 2, end: 3 }]);
  assert.equal(await dock(page).locator('a[href^="file:"]').count(), 0);
  assert.equal(await dock(page).getByText(/file:\/\//).count(), 0);
  // The citation must reveal its file even if this pane previously hid its ancestors.
  await page.getByRole('tab', { name: 'Code', exact: true }).click();
  const tree = page.getByRole('tree', { name: 'Project files', exact: true });
  const web = tree.getByRole('treeitem', { name: 'web', exact: true });
  await web.waitFor();
  if (await web.getAttribute('aria-expanded') === 'true') await web.click();
  await visible(tree.getByRole('treeitem', { name: 'web', exact: true, expanded: false }));
  await chip.click();
  await page.waitForURL(shell.url + '/workspace?app=' + id + '&tab=code&file=web%2Fsrc%2Fmain.jsx&lines=2-3');
  const editor = page.getByRole('textbox', { name: 'Editor for ' + path, exact: true });
  await visible(editor);
  await visible(tree.getByRole('treeitem', { name: 'main.jsx', selected: true }));
  assert.equal(await tree.getByRole('treeitem', { selected: true }).getAttribute('title'), path);
  const selected = await editor.evaluate(field => field.value.slice(field.selectionStart, field.selectionEnd));
  assert.equal(selected, lines.slice(1, 3).join('\n'));
});

test('dock title keeps the whole chat title, clipped only by its width, with full tooltip', async (t) => {
  const { page } = await workspace(t, { messages: [user(longTitle), assistant('First turn')] });
  await visible(dock(page).getByText('First turn'));
  assert.equal(await header(page).getAttribute('title'), longTitle, 'Full title should be the chat title');
  assert.equal(await header(page).locator('.jini-conv-title-button').getAttribute('title'), 'Dock workspace - ' + longTitle,
    'Hover text on the title names the app too');
  assert.equal((await header(page).innerText()).trim(), longTitle);
  await screenshot(page, '01-workspace-dock');
});

test('legacy migration only clears a snapshot it has durably imported', async (t) => {
  const defects = [];
  const { page, id } = await workspace(t);
  const legacyId = randomUUID();
  const first = user('First legacy turn');
  const newer = assistant('A reply saved by the older tab while import was in flight.');
  const lateReply = assistant('Long legacy reply. ' + 'x'.repeat(70_000));
  const seeded = [first];
  const latest = [first, newer];
  const keys = { transcript: 'jenzi-chat:' + id, thread: 'jenzi-thread:' + id };
  const seed = (messages) => page.evaluate(({ keys, legacyId, messages }) => {
    localStorage.setItem(keys.transcript, JSON.stringify({ open: true, messages }));
    localStorage.setItem(keys.thread, JSON.stringify(legacyId));
  }, { keys, legacyId, messages });
  const readKeys = () => page.evaluate(({ transcript, thread }) => [localStorage.getItem(transcript), localStorage.getItem(thread)], keys);
  await seed(seeded);
  let inject = true;
  await page.route('**/api/tools/call', async (route) => {
    const request = route.request().postDataJSON();
    if (inject && request?.tool === 'chat.import' && request.input.id === legacyId) {
      inject = false;
      const response = await route.fetch({ headers: { ...route.request().headers(), ...shell.sessionHeaders() } });
      assert.equal(response.status(), 200, 'The initial import must succeed before the old tab writes newer data');
      await seed(latest);
      await route.fulfill({ response });
      return;
    }
    await route.fallback();
  });
  await page.reload();
  await visible(dock(page).locator('.jini-message-content').getByText(first.content, { exact: true }));
  await page.reload();
  await visible(dock(page).locator('.jini-message-content').getByText(first.content, { exact: true }));
  const list = await call('chat.list', { appId: id }).then(r => r.json());
  const rows = (await Promise.all(list.map(({ id: thread }) => call('chat.messages', { appId: id, id: thread }).then(r => r.json())))).flat();
  if (!rows.some(({ content }) => content === newer.content)) defects.push('Migration acknowledged an older snapshot, then discarded the newer browser reply');
  if ((await readKeys()).some(value => value !== null)) defects.push('Successful migration did not clear the exact snapshot it saved');

  // A different app can have a legacy message ID already present in SQLite. It must
  // recover its own reply, not receive the original row or silently drop the collision.
  const other = await workspace(t, { name: 'Second legacy app' });
  const otherId = randomUUID();
  const collision = { ...first, content: 'Distinct transcript in a different app' };
  const otherKey = 'jenzi-chat:' + other.id;
  const longOnly = await workspace(t, { name: 'Long legacy app', messages: [user('Long question'), lateReply] });
  const longRows = await call('chat.messages', { appId: longOnly.id, id: longOnly.legacyId }).then(r => r.json());
  if (!longRows.some(({ content }) => content === lateReply.content)) defects.push('Valid 70 KB legacy reply was not migrated under the original 350 KB limit');
  const shortReply = assistant('Reply to the other app only');
  await other.page.evaluate(({ app, otherId, items }) => {
    localStorage.setItem('jenzi-thread:' + app, JSON.stringify(otherId));
    localStorage.setItem('jenzi-chat:' + app, JSON.stringify({ open: true, messages: items }));
  }, { app: other.id, otherId, items: [collision, shortReply] });
  const listed = (tab) => tab.waitForResponse(response => {
    const request = response.request().postDataJSON();
    return request?.tool === 'chat.list' && request.input.appId === other.id;
  });
  const otherListed = listed(other.page);
  await other.page.reload();
  await otherListed;
  const second = await call('chat.messages', { appId: other.id, id: otherId }).then(r => r.json());
  if (JSON.stringify(second.map(({ content }) => content)) !== JSON.stringify([collision.content, shortReply.content])) {
    defects.push('Migration silently dropped a colliding legacy message ID in the other app');
  }

  const malformed = '{"open":true,"messages":[{"role":"user","content":"recoverable fragment"}]}';
  await other.page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: otherKey, raw: malformed });
  const loaded = listed(other.page);
  await other.page.reload();
  await loaded;
  if (await other.page.evaluate(key => localStorage.getItem(key), otherKey) !== malformed) defects.push('Unreadable legacy storage was deleted instead of kept for recovery');
  const savedReply = page.waitForResponse(response => {
    const request = response.request().postDataJSON();
    return request?.tool === 'chat.save' && request.input.message.role === 'assistant' && request.input.message.runStatus === 'succeeded';
  }, { timeout: 6000 });
  const turn = await send(page, 'Fixture long reply');
  await visible(dock(page).getByText(/^Fixture long response:/));
  const savedResponse = await savedReply;
  const stored = await call('chat.messages', { appId: id, id: turn.threadId }).then(r => r.json());
  const displayedReply = savedResponse.request().postDataJSON().input.message.content;
  // History must preserve every character of a long reply.
  assert.equal(savedResponse.status(), 200);
  assert.equal(displayedReply.length, 'Fixture long response: '.length + 70_000);
  assert.equal(stored.find(({ id }) => id === turn.replyId)?.content, displayedReply);
  assert.deepEqual(defects, []);
});

const multiAgentSwitch = page => page.getByRole('switch', { name: 'Use multiple agents', exact: true });
async function openAgentBehavior(page) {
  await dock(page).getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitem', { name: 'More settings…', exact: true }).click();
  await page.getByRole('tab', { name: 'Agent behavior', exact: true }).click();
}
const closeChatSettings = page => page.getByRole('dialog', { name: 'Chat settings' }).getByRole('button', { name: 'Close', exact: true }).click();

test('the multi-agent preference persists and only enables Claude delegation', async (t) => {
  // The shell is shared by this file, so put the switches back afterwards.
  const save = async (tool, input) => assert.ok((await call(tool, input)).ok);
  await setPermissions(save, false);
  t.after(() => setPermissions(save, true));
  const { page, id } = await workspace(t, { setupPage: async page => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('multi-agent-fixture')) {
        localStorage.setItem('jenzi:preferSubagents', 'false');
        sessionStorage.setItem('multi-agent-fixture', 'true');
      }
    });
  } });
  const readPreference = async () => {
    const response = await call('chat.multi_agent_preference', {});
    assert.ok(response.ok);
    return (await response.json()).value;
  };
  const waitForPreference = expected => until(readPreference, value => value === expected, 'The server did not save the multi-agent preference');
  const waitForReply = reply => until(() => call('chat.messages', { appId: id, id: reply.threadId }).then(r => r.json()),
    rows => rows.some(row => row.id === reply.replyId && row.runStatus === 'succeeded'), 'The scripted reply did not settle');
  await openAgentBehavior(page);
  const toggle = multiAgentSwitch(page);
  const checked = expected => until(() => toggle.isChecked(), value => value === expected,
    'The toggle did not show the saved multi-agent preference');
  await checked(false);
  assert.equal(await readPreference(), false);
  // The saved permission is a second, separate switch, under its own name on the permissions tab.
  await page.getByRole('tab', { name: 'Agent permissions', exact: true }).click();
  const permission = page.getByRole('switch', { name: 'Subagents', exact: true });
  await visible(permission);
  await permission.click();
  await until(async () => (await (await call('chat.behavior.get', {})).json()).subagents, value => value === true,
    'The permissions switch did not save the Subagents permission');
  await permission.click();
  await until(async () => (await (await call('chat.behavior.get', {})).json()).subagents, value => value === false,
    'The permissions switch did not turn the Subagents permission off');
  await page.getByRole('tab', { name: 'Agent behavior', exact: true }).click();
  await screenshot(page, '04-multi-agent-settings');

  const failSave = async route => {
    const { tool, input } = route.request().postDataJSON();
    if (tool === 'chat.multi_agent_preference' && input.value === true) {
      return route.fulfill({ status: 500, json: { error: 'Fixture save failure' } });
    }
    await route.fallback();
  };
  await page.route('**/api/tools/call', failSave);
  await toggle.click();
  await visible(page.getByText(/couldn't save/i));
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await readPreference(), false);
  await page.unroute('**/api/tools/call', failSave);

  await toggle.click();
  await checked(true);
  await waitForPreference(true);
  await closeChatSettings(page);
  const first = await send(page, 'Fixture multiagent on');
  assert.equal(Object.hasOwn(first, 'preferSubagents'), false);
  await waitForReply(first);
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }));
  await openAgentBehavior(page);
  await toggle.click();
  await checked(false);
  await waitForPreference(false);
  await closeChatSettings(page);
  let originalReplyInput;
  const legacyReply = async route => {
    const request = route.request().postDataJSON();
    if (request.tool !== 'agent.reply.start') return route.fallback();
    originalReplyInput = request.input;
    await route.continue({ postData: JSON.stringify({ ...request, input: { ...request.input, preferSubagents: true } }) });
  };
  await page.route('**/api/tools/call', legacyReply);
  const second = await send(page, 'Fixture multiagent off');
  await waitForReply(second);
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }).nth(1));
  await page.unroute('**/api/tools/call', legacyReply);
  assert.equal(Object.hasOwn(originalReplyInput, 'preferSubagents'), false);
  const restored = page.waitForResponse(response => {
    const request = response.request().postDataJSON();
    return request?.tool === 'chat.messages' && request.input.id === second.threadId;
  });
  const [history] = await Promise.all([restored, page.reload()]);
  assert.ok(history.ok());
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }).nth(1));
  await openAgentBehavior(page);
  await checked(false);
  const other = await workspace(t, { setupPage: async page => {
    await page.addInitScript(() => localStorage.setItem('jenzi:preferSubagents', 'true'));
  } });
  await openAgentBehavior(other.page);
  const otherToggle = multiAgentSwitch(other.page);
  await until(() => otherToggle.isChecked(), value => value === false,
    'The second browser did not use the server preference');
  await toggle.click();
  await checked(true);
  await until(() => otherToggle.isChecked(), value => value === true,
    'The open window did not refresh after the server preference changed');
  assert.equal(await readPreference(), true);
  await closeChatSettings(page);
  const third = await send(page, 'Fixture multiagent restored');
  assert.equal(Object.hasOwn(third, 'preferSubagents'), false);
  await waitForReply(third);
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }).nth(2));
  const rows = await logRows();
  const runs = ['on', 'off', 'restored'].map(state => rows.find(r => r.prompt?.includes('Fixture multiagent ' + state)));
  const denied = ({ args }) => {
    const start = args.indexOf('--disallowedTools');
    if (start < 0) return [];
    const end = args.findIndex((arg, index) => index > start && arg.startsWith('-'));
    return args.slice(start + 1, end < 0 ? undefined : end);
  };
  assert.deepEqual(denied(runs[0]).sort(), denied(runs[2]).sort());
  for (const [index, run] of runs.entries()) {
    for (const tool of ['Agent', 'Task']) assert.equal(denied(run).includes(tool), index === 1, tool);
    if (index !== 1) assert.ok(!denied(run).includes('SubagentHandback'));
    for (const tool of ['Bash', 'Edit', 'Write', 'Read', 'Glob', 'Grep', 'SendMessage', 'TaskOutput', 'TeamCreate', 'TeamDelete', 'Skill', 'WebFetch']) {
      assert.ok(denied(run).includes(tool), tool + ' was restored by the dock preference');
    }
    assert.ok(!run.args.includes('bypassPermissions'));
    assert.ok(run.args.includes('--strict-mcp-config') && run.args.includes('mcp__jini__*'));
  }
});

test('two quick multi-agent flips show and save the last choice', async t => {
  assert.ok((await call('chat.multi_agent_preference', { value: true })).ok);
  const { page } = await workspace(t);
  const release = Promise.withResolvers();
  const writes = [];
  const delaySave = async route => {
    const { tool, input } = route.request().postDataJSON();
    if (tool !== 'chat.multi_agent_preference' || typeof input.value !== 'boolean' || input.migrate) return route.fallback();
    writes.push(input.value);
    await release.promise;
    await route.continue();
  };
  await page.route('**/api/tools/call', delaySave);
  await openAgentBehavior(page);
  const toggle = multiAgentSwitch(page);
  try {
    assert.equal(await toggle.isChecked(), true);
    await toggle.click();
    await until(() => writes, values => values.length === 1, 'The first save did not start');
    assert.equal(await toggle.isChecked(), false, 'Show the first choice while its save is pending');
    await toggle.click();
    assert.equal(await toggle.isChecked(), true, 'Show the last choice while the first save is pending');
  } finally {
    release.resolve();
  }
  const saved = await page.waitForResponse(response => response.request().postDataJSON()?.tool === 'chat.multi_agent_preference'
    && response.request().postDataJSON().input.value === true, { timeout: 10_000 });
  assert.ok(saved.ok());
  assert.deepEqual(writes, [false, true]);
  assert.deepEqual(await (await call('chat.multi_agent_preference', {})).json(), { value: true });
});

test('subagent-capable Codex stays bounded on fresh launches and resumes', () => {
  const codex = { id: 'codex', supportsNativeToolAccess: true, supportsSubagents: true };
  for (const runtimeContext of [{ cwd: chosen }, { cwd: chosen, resumeSessionId: randomUUID() }]) {
    const codexArgs = enabled => buildCodexArgs({ imagePaths: [] }, {
      options: launchOptions(enabled, codex.id, false, false, codex), runtimeContext, extraAllowedDirs: [chosen],
    });
    const on = codexArgs(true), off = codexArgs(false);
    // The bounded Codex launch must never regain native writes or subagents
    // from the general dock preference, including on resume.
    assert.deepEqual(on, off);
    for (const option of ['features.multi_agent=false', 'features.collab=false', 'features.shell_tool=false',
      'features.apply_patch_freeform=false', 'sandbox_mode="read-only"']) assert.ok(on.includes(option), option);
    for (const option of ['features.plugins=false', 'features.apps=false', 'features.skill_mcp_dependency_install=false',
      'skills.include_instructions=false', 'skills.bundled.enabled=false']) assert.ok(on.includes(option), option);
    if (!runtimeContext.resumeSessionId) assert.equal(on[on.indexOf('--add-dir') + 1], chosen);
  }
});

test('native resumes go back to their own thread after opening another chat', async (t) => {
  const { page } = await workspace(t);
  const first = await send(page, 'Fixture session alpha');
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }));
  await newChat(page);
  const other = await send(page, 'Fixture session beta');
  assert.notEqual(first.threadId, other.threadId);
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }));
  await openChats(page);
  await page.getByTestId('conversation-select-' + first.threadId).click();
  await until(() => active(page), id => id === first.threadId, 'First thread was not selected');
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }));
  await visible(dock(page).locator('.jini-message-content').getByText('Fixture session alpha', { exact: true }));
  const resumed = await send(page, 'Fixture session alpha continued');
  assert.equal(resumed.threadId, first.threadId);
  assert.equal(resumed.previousReplyId, first.replyId);
  const rows = await until(logRows, xs => xs.some(r => r.prompt?.includes('Fixture session alpha continued')), 'No resumed launch');
  const alpha = rows.find(r => r.prompt?.includes('Fixture session alpha') && !r.prompt.includes('continued'));
  const beta = rows.find(r => r.prompt?.includes('Fixture session beta'));
  const again = rows.find(r => r.prompt?.includes('Fixture session alpha continued'));
  assert.equal(again.resume, alpha.session, 'CLI must resume the first chat, not the most recent one');
  assert.notEqual(again.resume, beta.session);
});

test('Jini jump arrows switch direction in a long transcript', async (t) => {
  const { page } = await workspace(t, {
    messages: Array.from({ length: 12 }, (_, i) => [user('Question ' + i), assistant(('Long response paragraph ' + i + '.\n\n').repeat(14))]).flat(),
  });
  const up = dock(page).getByRole('button', { name: 'Jump to top' });
  const down = dock(page).getByRole('button', { name: 'Jump to latest' });
  await visible(up);
  await screenshot(page, '05-jump-to-top');
  await up.click();
  await visible(down);
  await screenshot(page, '06-jump-to-latest');
  await down.click();
  await visible(up);
});

test('the dock has no expand button; the full-screen chat is its own page', async (t) => {
  const { page } = await workspace(t);
  assert.equal(await dock(page).getByRole('button', { name: /(Expand|Collapse) assistant panel/ }).count(), 0);
  const nav = page.getByRole('navigation', { name: 'Jenzi navigation' });
  await nav.getByRole('tab', { name: 'Jenzi', exact: true }).click();
  await nav.getByRole('link', { name: 'Chat', exact: true }).click();
  const chat = page.getByRole('region', { name: 'Chat', exact: true });
  await visible(chat);
  assert.match(new URL(page.url()).pathname, /^\/chat$/);
  assert.equal(await dock(page).count(), 0, 'the full page replaces the docked panel instead of showing two');
  await visible(chat.locator('textarea.jini-composer-input'));
  const [box, view] = [await chat.boundingBox(), page.viewportSize()];
  assert.ok(box.width > view.width * 0.6, 'The page chat fills the main area, not a 380px column');
  await screenshot(page, '07-full-page-chat');
  await visible(chat.getByRole('button', { name: 'Chats', exact: true }));
  await chat.getByRole('button', { name: 'Back to side panel', exact: true }).click();
  await visible(dock(page).locator('textarea.jini-composer-input'));
  assert.equal(await page.getByRole('region', { name: 'Chat', exact: true }).count(), 0);
  assert.doesNotMatch(new URL(page.url()).pathname, /^\/chat$/);
});

test('the full-screen chat lists chats from every app', async (t) => {
  const { page, id } = await workspace(t, { name: 'Chat page app' });
  const created = await (await call('chat.create', { appId: id })).json();
  assert.ok(created.id);
  await call('chat.save', { appId: id, id: created.id, message: { id: randomUUID(), role: 'user', content: 'Plan the garden planner' } });
  await page.goto(shell.url + '/chat');
  const chat = page.getByRole('region', { name: 'Chat', exact: true });
  await visible(chat);
  await chat.getByRole('button', { name: 'Chats', exact: true }).click({ timeout: 3500 });
  await visible(page.getByTestId('conversation-menu').getByText(/Chat page app · /));
});

test('workspace breadcrumb renames the app and persists the name', async (t) => {
  const { page, id } = await workspace(t, { name: 'Before app rename' });
  await page.getByRole('heading', { level: 1, name: 'Before app rename' }).click();
  const editor = page.getByRole('textbox', { name: 'Rename app' });
  await visible(editor);
  await editor.fill('After app rename');
  await screenshot(page, '08-breadcrumb-editor');
  await editor.press('Enter');
  await visible(page.getByRole('heading', { level: 1, name: 'After app rename' }));
  await page.reload();
  await visible(page.getByRole('heading', { level: 1, name: 'After app rename' }));
  const apps = await call('apps.list', {}).then(r => r.json());
  assert.equal(apps.find(app => app.id === id).name, 'After app rename');
});

test('workspace agent can call its scoped rename tool without an approval', async (t) => {
  const { page, id } = await workspace(t, { name: 'Before agent rename' });
  await send(page, 'Fixture call rename tool');
  const rows = await until(logRows, xs => xs.some(r => r.renameToolResult), 'Expected MCP rename result');
  const output = rows.find(r => r.renameToolResult).renameToolResult;
  assert.equal(output.isError ?? false, false, JSON.stringify(output));
  assert.match(JSON.stringify(output), /Renamed by agent tool/);
  const apps = await call('apps.list', {}).then(r => r.json());
  assert.equal(apps.find(app => app.id === id).name, 'Renamed by agent tool');
  await visible(page.getByRole('heading', { level: 1, name: 'Renamed by agent tool' }));
  assert.equal(await page.getByRole('dialog').count(), 0);
});

test('long folder paths leave the confirmation dismiss button on-screen', async (t) => {
  const { page } = await workspace(t);
  await dock(page).getByRole('button', { name: 'Choose a folder' }).click();
  const notice = dock(page).locator('.jini-folder-drop-notice--confirmation');
  await visible(notice);
  const fits = await notice.evaluate((node) => {
    const row = node.parentElement.getBoundingClientRect();
    const dismiss = node.querySelector('button[aria-label="Dismiss"]').getBoundingClientRect();
    return dismiss.right <= row.right && dismiss.bottom <= row.bottom;
  });
  assert.ok(fits, 'Long folder notice pushes its dismiss control outside the composer');
});

async function holdChatResponse(t, page, tool, matches = () => true) {
  const arrived = Promise.withResolvers();
  const release = Promise.withResolvers();
  const intercept = async route => {
    const request = route.request().postDataJSON();
    if (request?.tool !== tool || !matches(request.input)) return route.fallback();
    arrived.resolve();
    await release.promise;
    return route.fallback();
  };
  const path = '**/api/tools/call';
  await page.route(path, intercept);
  t.after(() => release.resolve());
  return {
    arrived: arrived.promise,
    async release() {
      release.resolve();
      await page.unroute(path, intercept);
    },
  };
}

test('New chat hides the previous reply while opening and cannot carry a stale fragment into the first turn',
  { timeout: 45_000 }, async t => {
    const fragment = 'Old Echo Relay marker -rn';
    const { page, id, legacyId } = await workspace(t, {
      messages: [user('Old dashboard plan'), assistant(fragment)], setupPage: stubInventory,
    });
    const panel = dock(page);
    const old = panel.getByText(fragment, { exact: true });
    await visible(old);
    const pending = await holdChatResponse(t, page, 'chat.create');
    await panel.getByRole('button', { name: 'New chat', exact: true }).click();
    await pending.arrived;
    try {
      await old.waitFor({ state: 'hidden', timeout: 3000 });
      assert.equal(await panel.locator('textarea.jini-composer-input').isEditable(), false);
    } finally { await pending.release(); }
    const second = await until(() => active(page), value => value && value !== legacyId, 'The new chat did not open');
    assert.equal(await panel.locator('textarea.jini-composer-input').inputValue(), '');
    const prompt = 'Start the fresh planning session';
    const request = await send(page, prompt);
    assert.equal(request.threadId, second);
    assert.doesNotMatch(request.prompt, /Old Echo Relay|Old dashboard plan/);
    await visible(panel.getByText('Fixture engine replied.', { exact: true }));
    assert.equal(await old.count(), 0);
    const transcript = thread => call('chat.messages', { id: thread, appId: id }).then(response => response.json());
    assert.deepEqual((await transcript(second)).map(row => row.content), [prompt, 'Fixture engine replied.']);
    assert.deepEqual((await transcript(legacyId)).map(row => row.content), ['Old dashboard plan', fragment]);
  });

test('the dock cannot send from the old thread while New chat is pending', { timeout: 30_000 }, async t => {
  const { page } = await workspace(t, { setupPage: stubInventory });
  const first = await send(page, 'Fixture original thread');
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }));
  const pending = await holdChatResponse(t, page, 'chat.create');
  await openChats(page);
  await page.getByTestId('conversation-new').click();
  await pending.arrived;
  const composer = dock(page).locator('textarea.jini-composer-input');
  try {
    if (await composer.isEditable()) {
      const premature = await send(page, 'Fixture sent during New chat');
      assert.notEqual(premature.threadId, first.threadId, 'New chat sent from the old thread while creation was pending');
      assert.fail('The old composer accepted a message before the new thread opened');
    }
  } finally {
    await pending.release();
  }
  await until(() => active(page), id => id && id !== first.threadId, 'The new chat did not become active');
  const fresh = await send(page, 'Fixture new thread');
  assert.equal(fresh.threadId, await active(page));
  assert.notEqual(fresh.threadId, first.threadId);
});

test('the dock cannot lose a draft to New chat after reloading a workspace', { timeout: 30_000 }, async t => {
  const { page } = await workspace(t, { setupPage: stubInventory });
  const first = await send(page, 'Fixture thread before reload');
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }));
  await page.reload();
  await visible(dock(page).getByRole('heading', { name: 'Fixture thread before reload', exact: true }));
  const pending = await holdChatResponse(t, page, 'chat.create');
  await openChats(page);
  await page.getByTestId('conversation-new').click();
  await pending.arrived;
  const composer = dock(page).locator('textarea.jini-composer-input');
  const draft = 'Fixture draft after reload';
  let typedWhileCreating = false;
  try {
    if (await composer.isEditable()) {
      await composer.fill(draft);
      typedWhileCreating = true;
    }
  } finally {
    await pending.release();
  }
  await until(() => active(page), id => id && id !== first.threadId, 'The new chat did not become active after reload');
  if (typedWhileCreating) {
    assert.equal(await composer.inputValue(), draft, 'New chat discarded the draft typed after reload before Send');
  }
  const fresh = await send(page, draft);
  assert.equal(fresh.threadId, await active(page));
  assert.notEqual(fresh.threadId, first.threadId);
});

test('text typed while an app page is still finding its app stays in that app’s chat', { timeout: 30_000 }, async t => {
  const { page, id } = await workspace(t, { setupPage: stubInventory });
  const pending = await holdChatResponse(t, page, 'apps.list');
  await page.reload();
  await pending.arrived;
  const composer = dock(page).locator('textarea.jini-composer-input');
  const draft = 'Fixture typed as the app opens';
  // Playwright types as soon as the message box accepts text, as a quick owner would.
  const typed = composer.fill(draft);
  await Promise.race([typed, visible(dock(page).getByRole('status').getByText('Restoring chat…', { exact: true }))]);
  await pending.release();
  await typed;
  await visible(dock(page).getByText('What should we change in Dock workspace?', { exact: true }));
  assert.equal(await composer.inputValue(), draft, 'Opening the app discarded the typed text');
  const request = page.waitForRequest(req => req.url().endsWith('/api/tools/call') && req.postDataJSON()?.tool === 'agent.reply.start');
  await dock(page).getByRole('button', { name: 'Send', exact: true }).click();
  assert.equal((await request).postDataJSON().input.id, id);
});

test('an engine list opened while an app page is still finding its app stays open', { timeout: 30_000 }, async t => {
  const { page } = await workspace(t, { setupPage: stubInventory });
  const pending = await holdChatResponse(t, page, 'apps.list');
  await page.reload();
  await pending.arrived;
  await visible(dock(page).getByRole('status').getByText('Restoring chat…', { exact: true }));
  const picker = dock(page).getByRole('button', { name: 'Choose agent' });
  const list = page.getByRole('dialog', { name: 'Choose agent' });
  // Open the list as soon as the button can be used, as a quick owner would.
  const early = await picker.isVisible();
  if (early) {
    await picker.click();
    await visible(list);
  }
  await pending.release();
  await visible(dock(page).getByText('What should we change in Dock workspace?', { exact: true }));
  if (!early) await picker.click();
  await visible(list);
});

test('a remembered chat that cannot load offers Try again and then opens', { timeout: 30_000 }, async t => {
  const { page, id } = await workspace(t, { name: 'Failed restore', setupPage: stubInventory });
  const first = await send(page, 'Fixture chat to reopen');
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }));
  const path = '**/api/tools/call';
  const fail = route => {
    const request = route.request().postDataJSON();
    if (request?.tool !== 'chat.messages' || request.input.appId !== id || request.input.id !== first.threadId) return route.fallback();
    return route.fulfill({ status: 500, json: { error: 'Fixture read failed.' } });
  };
  await page.route(path, fail);
  await page.reload();
  const again = dock(page).getByRole('button', { name: 'Try again', exact: true });
  await visible(again);
  assert.equal(await dock(page).getByText('Restoring chat…', { exact: true }).count(), 0);
  await page.unroute(path, fail);
  await again.click();
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }));
  assert.equal(await active(page), first.threadId);
});

test('the dock does not expose a gear menu that history restoration will replace', { timeout: 30_000 }, async t => {
  const { page, id } = await workspace(t, { name: 'Restore chat', setupPage: stubInventory });
  const first = await send(page, 'Fixture saved thread');
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }));
  const pending = await holdChatResponse(t, page, 'chat.messages', input => input.appId === id && input.id === first.threadId);
  await page.reload();
  await pending.arrived;
  const settings = dock(page).getByRole('button', { name: 'Settings', exact: true });
  const toggle = page.getByRole('menuitemcheckbox', { name: 'Thinking', exact: true });
  let openedBeforeRestore = false;
  try {
    if (await settings.isVisible() && await settings.isEnabled()) {
      await settings.click();
      await visible(toggle);
      openedBeforeRestore = true;
    }
  } finally {
    await pending.release();
  }
  await visible(dock(page).getByRole('heading', { name: 'Fixture saved thread', exact: true }));
  if (openedBeforeRestore) {
    assert.ok(await toggle.isVisible(), 'History restoration detached the open Settings menu');
  }
  if (!openedBeforeRestore) await settings.click();
  const before = await toggle.getAttribute('aria-checked');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-checked'), String(before !== 'true'));
  await settings.click();
  await openAgentBehavior(page);
  // Claude supports multiple agents, so Agent behavior offers the switch.
  assert.equal(await multiAgentSwitch(page).count(), 1);
});
