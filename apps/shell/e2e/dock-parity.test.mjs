import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { buildCodexArgs } from '@jini-ai/agent-runtime';
import { startShell } from '../server/start.mjs';
import { launchOptions } from '../src/shared/engine-policy.ts';

const { chromium } = await import(process.env.JENZI_E2E_PLAYWRIGHT ?? 'playwright');
const out = process.env.JENZI_E2E_SCREENSHOTS;
const screenshot = (page, name) => out && page.screenshot({ path: join(out, name + '.png') });
const scratch = await mkdtemp(join(tmpdir(), 'jenzi-dock-e2e-'));
const chosen = join(scratch, 'Chosen folder');
const launches = join(scratch, 'launches.jsonl');
const logRows = async () => (await readFile(launches, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse);
const longTitle = 'The longest migration title you can imagine';
const hint = /PNG, JPEG, GIF or WebP up to 4 MB/;
let shell, browser;
before(async () => {
  const port = Number(process.env.JENZI_PORT ?? '5418');
  assert.ok(port >= 5411 && port <= 5419, 'Use an isolated test port.');
  process.env.JENZI_PORT = String(port);
  process.env.JENZI_SHELL_DATA_DIR = join(scratch, 'profile');
  await mkdir(chosen);
  const bin = join(scratch, 'bin');
  await mkdir(bin);
  const fixture = await readFile(new URL('./fixtures/claude.mjs', import.meta.url), 'utf8');
  await writeFile(join(bin, 'claude'), fixture.replace(/'__LAUNCH_LOG__'/, JSON.stringify(launches)), { mode: 0o700 });
  process.env.PATH = bin + ':' + process.env.PATH;
  if (out) await mkdir(out, { recursive: true });
  shell = await startShell({ folderPicker: { available: true, pick: async () => chosen } });
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
});
after(async () => {
  await browser?.close();
  await shell?.close();
  const profileHash = createHash('sha256').update(join(scratch, 'profile')).digest('hex').slice(0, 24);
  await rm(join(homedir(), '.jenzi-agent-' + profileHash), { recursive: true, force: true });
  await rm(scratch, { recursive: true, force: true });
});

async function call(tool, input, { accept = 'application/json' } = {}) {
  return fetch(shell.url + '/api/tools/call', {
    method: 'POST', headers: { origin: shell.url, 'content-type': 'application/json', accept },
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
async function workspace(t, { name = 'Dock workspace', messages, viewport = { width: 1440, height: 900 } } = {}) {
  const response = await call('apps.create', { name });
  assert.equal(response.status, 200);
  const { id } = await response.json();
  const legacyId = randomUUID();
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  t.after(() => context.close());
  if (messages) {
    const prep = await context.newPage();
    await prep.goto(shell.url);
    await prep.evaluate(({ app, id, items }) => {
      localStorage.setItem('jenzi-thread:' + app, JSON.stringify(id));
      localStorage.setItem('jenzi-chat:' + app, JSON.stringify({ open: true, messages: items }));
    }, { app: id, id: legacyId, items: messages });
    await prep.close();
  }
  const page = await context.newPage();
  await page.goto(shell.url + '/workspace?app=' + id);
  await visible(page.getByRole('heading', { level: 1, name, exact: true }));
  if (!await dock(page).isVisible()) await page.getByRole('button', { name: 'Agent chat', exact: true }).click();
  await visible(dock(page).getByPlaceholder('Message Jenzi…'));
  return { page, id, legacyId };
}
const user = (content) => ({ id: randomUUID(), role: 'user', content });
const assistant = (content) => ({ id: randomUUID(), role: 'assistant', content, runStatus: 'succeeded' });
async function send(page, message) {
  await dock(page).getByPlaceholder('Message Jenzi…').fill(message);
  const request = page.waitForRequest(req => req.url().endsWith('/api/tools/call') && req.postDataJSON()?.tool === 'agent.reply', { timeout: 10_000 });
  await dock(page).getByRole('button', { name: 'Send', exact: true }).click({ timeout: 12_000 });
  return (await request).postDataJSON().input;
}
async function until(read, predicate, label) {
  for (let i = 0; i < 100; i++) {
    const result = await read();
    if (predicate(result)) return result;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail(label);
}

test('attachment limits are only shown on refusal', async (t) => {
  const { page } = await workspace(t);
  await hidden(dock(page).getByText(hint));
  await page.getByTestId('composer-attachment-input').setInputFiles({
    name: 'too-big.txt', mimeType: 'text/plain', buffer: Buffer.alloc(9000, 65),
  });
  await visible(dock(page).getByText(hint));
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

test('browser folder drop offers the path fallback without uploading directory entries', async (t) => {
  const { page } = await workspace(t);
  const uploads = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/attachments') uploads.push(request.url());
  });
  await dock(page).getByPlaceholder('Message Jenzi…').evaluate(el => {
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
  await page.getByTestId('conversation-delete-' + freshId).click();
  const dialog = page.getByRole('dialog');
  await visible(dialog);
  await dialog.getByRole('button', { name: 'Delete conversation', exact: true }).click();
  await hidden(page.getByTestId('conversation-item-' + freshId));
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
    await call('chat.delete', { appId, id: legacyId });
  }
  const preserved = (await call('chat.list', { appId: id }).then(r => r.json())).find(({ id }) => id === legacyId);
  assert.equal(preserved.title, 'Renamed legacy');
  assert.equal(preserved.messageCount, 2);
});

test('dock title uses chat title, twenty characters including ellipsis, with full tooltip', async (t) => {
  const { page } = await workspace(t, { messages: [user(longTitle), assistant('First turn')] });
  await visible(dock(page).getByText('First turn'));
  assert.equal(await header(page).getAttribute('title'), longTitle, 'Full title should be the chat title');
  assert.equal((await header(page).innerText()).trim(), longTitle.slice(0, 19) + '…');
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
      const response = await route.fetch();
      assert.equal(response.status(), 200, 'The initial import must succeed before the old tab writes newer data');
      await seed(latest);
      await route.fulfill({ response });
      return;
    }
    await route.continue();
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
  // The engine bridge has an existing live-output ceiling. History must preserve every
  // character it actually displayed, while import must preserve the larger legacy snapshot above.
  assert.equal(savedResponse.status(), 200);
  assert.equal(displayedReply.length, 64_000);
  assert.equal(stored.find(({ id }) => id === turn.replyId)?.content, displayedReply);
  assert.deepEqual(defects, []);
});

test('multi-agent defaults on and the gear toggle changes engine launch policy', async (t) => {
  const { page, id } = await workspace(t);
  const settings = dock(page).getByRole('button', { name: 'Settings', exact: true });
  await settings.click();
  const toggle = page.getByRole('menuitemcheckbox', { name: 'Multi-agent', exact: true });
  await visible(toggle);
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  await screenshot(page, '04-multi-agent-settings');
  await settings.click();
  const first = await send(page, 'Fixture multiagent on');
  assert.notEqual(first.preferSubagents, false);
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }));
  await settings.click();
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await settings.click();
  const second = await send(page, 'Fixture multiagent off');
  assert.equal(second.preferSubagents, false);
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }).nth(1));
  await until(() => call('chat.messages', { appId: id, id: second.threadId }).then(r => r.json()),
    rows => rows.some(({ id, runStatus }) => id === second.replyId && runStatus === 'succeeded'), 'The disabled run did not settle');
  await page.reload();
  await settings.click();
  assert.equal(await toggle.getAttribute('aria-checked'), 'false', 'The disabled preference should survive reload');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  await settings.click();
  const third = await send(page, 'Fixture multiagent restored');
  assert.equal(third.preferSubagents, true);
  await visible(dock(page).getByText('Fixture engine replied.', { exact: true }).nth(2));
  const rows = await logRows();
  const runs = ['on', 'off', 'restored'].map(state => rows.find(r => r.prompt?.includes('Fixture multiagent ' + state)));
  const denied = ({ args }) => {
    const start = args.indexOf('--disallowedTools');
    if (start < 0) return [];
    const end = args.findIndex((arg, index) => index > start && arg.startsWith('-'));
    return args.slice(start + 1, end < 0 ? undefined : end);
  };
  for (const run of [runs[0], runs[2]]) assert.deepEqual(denied(run), []);
  assert.deepEqual(denied(runs[1]).sort(), ['Agent', 'Task']);
  for (const { args } of runs) {
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'bypassPermissions', 'The toggle must not reduce other native access');
  }

  for (const runtimeContext of [{ cwd: chosen }, { cwd: chosen, resumeSessionId: randomUUID() }]) {
    const codexArgs = (enabled) => buildCodexArgs({ imagePaths: [] }, { options: launchOptions(enabled, 'codex'), runtimeContext, extraAllowedDirs: [chosen] });
    const on = codexArgs(true), off = codexArgs(false);
    const overrides = new Set(['features.multi_agent=false', 'features.collab=false']);
    const extra = off.filter(arg => overrides.has(arg));
    assert.deepEqual(extra, [...overrides]);
    assert.deepEqual(off.filter((arg, i) => !overrides.has(arg) && !(arg === '-c' && overrides.has(off[i + 1]))), on);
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
  await visible(dock(page).getByText('Fixture session alpha', { exact: true }));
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

test('dock can expand and collapse in the desktop-sized app', async (t) => {
  const { page } = await workspace(t);
  const before = await dock(page).boundingBox();
  const expand = dock(page).getByRole('button', { name: 'Expand assistant panel' });
  await visible(expand);
  await expand.click();
  const collapse = dock(page).getByRole('button', { name: 'Collapse assistant panel' });
  await visible(collapse);
  await until(() => dock(page).boundingBox(), ({ width }) => width > before.width, 'Desktop dock did not grow');
  await screenshot(page, '07-expanded-desktop');
  await collapse.click();
  await visible(expand);
  assert.equal((await dock(page).boundingBox()).width, before.width);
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
