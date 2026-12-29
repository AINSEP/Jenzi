import { answerApproval, approvalOption } from './fixtures/chat-approval.mjs';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPortPlan } from '../server/port-plan.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/backend-scratch/', import.meta.url));
const shot = (tab, name) => tab.screenshot({ path: join(scratchRoot, 'shots', name + '.png'), fullPage: true });

async function fixture(t, { selectFixtureModel = false } = {}) {
  await mkdir(join(scratchRoot, 'shots'), { recursive: true });
  // Existing agent fixture policy requires its working tree to be outside its simulated checkout.
  const repoRoot = await mkdtemp(join(scratchRoot, 'checkout-'));
  return actionFixture(t, { scratchRoot, sandbox: true, selectFixtureModel, shellOptions: {
    portPlan: createPortPlan(Number(process.env.JENZI_PORT ?? 5490), process.env.JENZI_PORT_RANGE ?? '5490-5499'), repoRoot, agyConfigHome: repoRoot,
    folderPicker: { available: false, pick: async () => null },
  } });
}

async function makeApp(call, name) {
  return (await call('apps.create', { name, platform: 'react' })).id;
}

test('workspace agent controls the selected app’s local store and opens its Admin route', { timeout: 90_000 }, async t => {
  const fx = await fixture(t, { selectFixtureModel: true });
  const id = await makeApp(fx.call, 'Managed store');
  const other = await makeApp(fx.call, 'Untouched sibling');
  const status = 'workspace.backend_status', enable = 'workspace.backend_enable';
  const admin = 'workspace.backend_admin', stop = 'workspace.backend_stop';
  const inspect = { toolId: status, input: {}, read: true };
  const { results: [before, enabled, active, opened] } = await fx.turn([
    inspect, { toolId: enable, input: {} }, inspect, { toolId: admin, input: { section: 'content' } },
  ], id);
  assert.deepEqual(toolOutput(before, status), { id, state: 'disabled' });
  assert.deepEqual(toolOutput(enabled, enable), { id, state: 'ready' });
  const ready = toolOutput(active, status);
  assert.equal(ready.state, 'ready');
  assert.deepEqual(ready, await fx.call(status, { id }));
  assert.ok((await stat(join(fx.profile, 'private', 'app-backend', id, 'app.sqlite'))).isFile());
  const route = new URL(toolOutput(opened, admin).href, fx.url);
  assert.equal(route.origin, fx.url);
  assert.equal(route.pathname, '/app-admin');
  assert.equal(route.searchParams.get('app'), id);
  assert.equal(route.searchParams.get('section'), 'content');
  const { results: [stopped] } = await fx.turn([{ toolId: stop, input: {} }], id);
  assert.deepEqual(toolOutput(stopped, stop), { id, state: 'stopped' });
  assert.deepEqual(await fx.call(status, { id }), { id, state: 'stopped' });
  assert.deepEqual(await fx.call(status, { id: other }), { id: other, state: 'disabled' });
  for (const toolId of [status, enable, admin, stop]) proveTool(t, toolId, 'workspace');
});

test('permanent app deletion removes its private store after a shell restart', async t => {
  const { call, profile, restartShell } = await fixture(t);
  const id = await makeApp(call, 'Store to remove');
  const sibling = await makeApp(call, 'Store to keep');
  const store = id => join(profile, 'private', 'app-backend', id, 'app.sqlite');
  for (const app of [id, sibling]) await call('workspace.backend_enable', { id: app });

  await call('apps.delete', { id });
  const { items: [first] } = await call('trash.list', {});
  assert.equal(first.entityId, id);
  assert.ok((await stat(store(id))).isFile(), 'Moving to Trash must preserve private storage');
  assert.equal((await call('trash.restore', { items: [{ entityType: 'App', entityId: id }] })).restored, 1);
  assert.ok((await stat(store(id))).isFile(), 'Restoring must preserve private storage');
  await call('apps.delete', { id });
  const { items: [second] } = await call('trash.list', {});
  assert.equal(second.entityId, id);

  await restartShell();
  assert.equal((await call('trash.purge', { ids: [second.id] })).purged, 1);
  await assert.rejects(stat(store(id)), { code: 'ENOENT' });
  assert.ok((await stat(store(sibling))).isFile(), 'Purge must preserve the sibling store');
});

test('enable isolates two app stores', { timeout: 120_000 }, async t => {
  const { call, request, profile, page, restartShell } = await fixture(t);
  const [a, b, plain] = await Promise.all([makeApp(call, 'Store A'), makeApp(call, 'Store B'), makeApp(call, 'Plain React')]);
  const before = await call('workspace.read_source', { id: a });
  const ready = async id => {
    const response = await request('workspace.backend_enable', { id });
    const result = await response.json();
    assert.equal(result.state, 'ready', `app ${id === a ? 'A' : 'B'} has no ready backend (${response.status})`);
    assert.equal(response.status, 200);
    assert.equal(result.id, id);
    assert.doesNotMatch(JSON.stringify(result), /sqlite|password|private|databasePath/i);
  };
  const store = id => join(profile, 'private', 'app-backend', id, 'app.sqlite');
  const ledger = id => {
    const db = new DatabaseSync(store(id), { readOnly: true });
    try { return db.prepare('SELECT id, checksum, applied_at FROM jenzi_app_migrations ORDER BY id').all(); }
    finally { db.close(); }
  };
  await ready(a);
  const original = await stat(store(a));
  assert.equal(original.mode & 0o077, 0, 'The database is not private to the desktop user');
  assert.equal((await readFile(store(a))).subarray(0, 16).toString(), 'SQLite format 3\0');
  assert.deepEqual(await call('workspace.backend_stop', { id: a }), { id: a, state: 'stopped' });
  const applied = ledger(a);
  assert.ok(applied.length > 0, 'The private database did not run its migration history');
  await restartShell();
  await ready(a);
  assert.equal((await stat(store(a))).ino, original.ino, 'Re-enable replaced the durable database');
  await ready(b);
  assert.notEqual((await stat(store(b))).ino, original.ino, 'Both apps resolved to the same database');
  await call('workspace.backend_stop', { id: a });
  assert.deepEqual(ledger(a), applied, 'Re-enable reapplied a migration');
  assert.equal((await call('workspace.backend_status', { id: b })).state, 'ready');
  assert.deepEqual(await call('workspace.backend_status', { id: plain }), { id: plain, state: 'disabled' });
  await assert.rejects(stat(store(plain)), { code: 'ENOENT' });
  assert.deepEqual(await call('workspace.read_source', { id: a }), before, 'Provisioning changed the app source or source snapshot');
  const main = label => ({ 'web/src/main.jsx': `import {createRoot} from 'react-dom/client'; createRoot(document.getElementById('root')).render(<h1>${label}</h1>);` });
  await call('workspace.write_files', { id: a, revision: before.revision, files: main('React A') });
  const view = await call('workspace.preview', { id: a });
  assert.ok(view.artifact?.html.includes('React A'));
  assert.doesNotMatch(view.artifact.html, /SQLite format 3|app\.sqlite|private\/app-backend/);
  const exported = await mkdtemp(join(scratchRoot, 'source-export-'));
  const { files } = await call('workspace.read_source', { id: a });
  assert.deepEqual(Object.keys(files).sort(), ['__tests__/e2e/README.md', '__tests__/integration/README.md', '__tests__/unit/README.md',
    'core/ports.ts', 'jenzi-check.mjs', 'jenzi.json', 'oxlint.json', 'package.json', 'tsconfig.json', 'web/index.html', 'web/src/main.jsx']);
  for (const [path, content] of Object.entries(files)) {
    const target = join(exported, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
    assert.doesNotMatch(await readFile(target, 'utf8'), /SQLite format 3|app\.sqlite|private\/app-backend/);
  }
  await call('workspace.write_files', { id: plain, revision: (await call('workspace.read_source', { id: plain })).revision, files: main('Plain React still previews') });
  const tab = await page('/workspace?app=' + plain + '&tab=preview');
  await tab.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: 'Plain React still previews' }).waitFor();
});

const appAdmin = (id, section) => `/app-admin?app=${id}&section=${section}`;
const newPassword = () => randomBytes(24).toString('base64url') + '!a1A';

async function openAdmin(fx, id, section = 'people') {
  const tab = await fx.page(appAdmin(id, section));
  const open = tab.getByRole('link', { name: 'Open local Admin', exact: true });
  const destination = new URL(await open.getAttribute('href'), tab.url());
  const status = tab.waitForResponse(response => response.url().endsWith(`/api/app-backend/${id}/admin/status`), { timeout: 15_000 });
  void status.catch(() => {});
  await tab.goto(destination.href);
  const response = await status;
  if (!response.ok()) {
    const incidents = await readFile(join(fx.profile, 'observability', 'incidents.jsonl'), 'utf8').catch(() => '');
    const body = await response.text().catch(() => '(response body unavailable after navigation)');
    assert.fail(`App Admin status returned ${response.status()} ${body}\n${incidents.slice(-3500)}`);
  }
  return tab;
}

async function setOwnerPassword(tab, password) {
  await tab.getByLabel('Owner password', { exact: true }).fill(password);
  await tab.getByRole('button', { name: 'Set owner password', exact: true }).click();
  await tab.getByText('Sign in to your workspace', { exact: true }).waitFor();
}

async function signInOwner(tab, password) {
  await tab.getByLabel('Username', { exact: true }).fill('owner');
  await tab.getByLabel('Password', { exact: true }).fill(password);
  await tab.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('managed Vue and Expo apps can opt into private local Admin', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const vue = await fx.call('apps.create', { name: 'Web fixture', platform: 'vue' });
  const expo = await fx.call('apps.create', { name: 'Mobile fixture', platform: 'expo' });

  const database = await fx.page(appAdmin(vue.id, 'database'));
  await database.getByRole('button', { name: 'Enable local data', exact: true }).click();
  const webAdmin = await openAdmin(fx, vue.id, 'database');
  const password = newPassword();
  await setOwnerPassword(webAdmin, password);
  await signInOwner(webAdmin, password);
  await webAdmin.getByRole('link', { name: 'Manage local data' }).click();
  await webAdmin.getByRole('button', { name: 'Stop local data', exact: true }).waitFor();
  assert.deepEqual(await fx.call('workspace.backend_status', { id: expo.id }), { id: expo.id, state: 'disabled' });

  assert.deepEqual(await fx.call('workspace.backend_enable', { id: expo.id }), { id: expo.id, state: 'ready' });
  const mobileAdmin = await openAdmin(fx, expo.id);
  await mobileAdmin.getByLabel('Owner password', { exact: true }).waitFor();
});

test('owner signs in to only their app', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const [a, b] = await Promise.all([makeApp(fx.call, 'Owner A'), makeApp(fx.call, 'Owner B')]);
  await fx.request('workspace.backend_enable', { id: a });
  const actual = await fx.request('workspace.backend_admin', { id: a, section: 'people' });
  assert.equal(actual.status, 200, 'app Admin login route not mounted');
  const backend = await fx.page(appAdmin(b, 'database'));
  const enable = backend.getByRole('button', { name: 'Enable local data', exact: true });
  await enable.waitFor();
  await shot(backend, 'backend-disabled');
  await enable.click();
  const open = backend.getByRole('link', { name: 'Open local Admin', exact: true });
  await open.waitFor();
  await shot(backend, 'backend-ready');
  const openHeight = await open.evaluate(el => el.getBoundingClientRect().height);
  assert.ok(openHeight >= 32, `Tovu Admin handoff sizing missing: Open local Admin ${openHeight}px`);
  const passwordA = newPassword(), passwordB = newPassword();
  const adminA = await openAdmin(fx, a);
  await adminA.getByLabel('Owner password', { exact: true }).waitFor();
  await shot(adminA, 'owner-setup');
  await setOwnerPassword(adminA, passwordA);
  await shot(adminA, 'owner-login');
  const adminB = await openAdmin(fx, b);
  const bAdminUrl = adminB.url();
  await setOwnerPassword(adminB, passwordB);
  await signInOwner(adminB, passwordA);
  await adminB.getByRole('alert').waitFor();
  assert.equal(await adminB.getByRole('button', { name: 'Sign out', exact: true }).count(), 0);

  await signInOwner(adminA, passwordB);
  await adminA.getByRole('alert').waitFor();
  assert.equal(await adminA.getByRole('button', { name: 'Sign out', exact: true }).count(), 0);

  await signInOwner(adminA, passwordA);
  const signOut = adminA.getByRole('button', { name: 'Sign out', exact: true });
  await signOut.waitFor();
  await shot(adminA, 'owner-admin');
  await adminA.goto(fx.url + appAdmin(a, 'settings') + '&local=1');
  await signOut.waitFor();
  await adminA.locator('main').getByRole('button', { name: 'Owner A', exact: true }).click({ timeout: 10_000 });
  const appName = adminA.getByRole('textbox', { name: 'Rename app' });
  await appName.fill('Renamed A');
  await appName.press('Enter');
  await adminA.locator('main').getByRole('button', { name: 'Renamed A', exact: true }).waitFor();
  assert.equal((await fx.call('apps.list', {})).find(app => app.id === a).name, 'Renamed A');
  await shot(adminA, 'owner-app-settings');
  const sameBrowserB = await adminA.context().newPage();
  await sameBrowserB.goto(bAdminUrl);
  await sameBrowserB.getByText('Sign in to your workspace', { exact: true }).waitFor();
  await sameBrowserB.close();
  assert.equal(await adminB.getByRole('button', { name: 'Sign out', exact: true }).count(), 0);
  await signOut.click();
  await adminA.getByText('Sign in to your workspace', { exact: true }).waitFor();
  await adminA.reload();
  await adminA.getByText('Sign in to your workspace', { exact: true }).waitFor();
  const builderOnly = await openAdmin(fx, a);
  await builderOnly.getByText('Sign in to your workspace', { exact: true }).waitFor();
  const source = JSON.stringify(await fx.call('workspace.read_source', { id: a }));
  assert.equal(source.includes(passwordA) || source.includes(passwordB), false, 'The source snapshot exposed an owner credential');
});

async function newOwner(fx, id, section) {
  await fx.call('workspace.backend_enable', { id });
  const admin = await openAdmin(fx, id, section);
  const password = newPassword();
  await setOwnerPassword(admin, password);
  await signInOwner(admin, password);
  await admin.getByRole('button', { name: 'Sign out', exact: true }).waitFor();
  return admin;
}

async function createDraft(admin, title, quantity, captureList = false) {
  const newEntry = admin.getByRole('link', { name: 'New entry', exact: true });
  await assert.doesNotReject(newEntry.waitFor({ timeout: 8000 }), 'record editor not mounted');
  const linkHeight = captureList ? await newEntry.evaluate(el => el.getBoundingClientRect().height) : undefined;
  if (captureList) await shot(admin, 'records-list');
  await newEntry.click();
  if (captureList) {
    await admin.getByLabel('Entry title', { exact: true }).waitFor();
    await shot(admin, 'record-new');
  }
  await admin.getByLabel('Entry title', { exact: true }).fill(title);
  await admin.getByLabel('Entry slug', { exact: true }).fill(title.toLowerCase().replaceAll(' ', '-'));
  await admin.getByRole('spinbutton', { name: /quantity/i }).fill(String(quantity));
  await admin.getByRole('button', { name: 'Save', exact: true }).click();
  await admin.getByRole('button', { name: 'Publish', exact: true }).waitFor();
  return linkHeight;
}

/** Restart the existing Jenzi shell in a new process on the same profile and origin. */
async function restartInNewProcess(fx) {
  await fx.restartShell(async () => {
    const entry = new URL('../server/start.mjs', import.meta.url).href;
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      const { startShell } = await import(${JSON.stringify(entry)});
      const shell = await startShell({ folderPicker: { available: false, pick: async () => null } });
      if (process.connected) {
        process.once('disconnect', async () => { await shell.close(); });
        process.send({ url: shell.url, headers: shell.sessionHeaders() }, error => { if (error) void shell.close(); });
      } else await shell.close();
    `], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: { ...process.env,
      JENZI_PORT: new URL(fx.url).port, JENZI_PORT_RANGE: process.env.JENZI_PORT_RANGE ?? '5490-5499', JENZI_SHELL_DATA_DIR: fx.profile,
    } });
    const exited = once(child, 'exit');
    void exited.catch(() => {});
    async function close() {
      if (child.connected) child.disconnect();
      await exited;
    }
    try {
      const [{ url, headers }] = await Promise.race([once(child, 'message', { signal: AbortSignal.timeout(90_000) }),
        exited.then(([code]) => { throw new Error(`Restarted Jenzi exited before listening (${code})`); })]);
      assert.equal(url, fx.url);
      return { url, close, sessionHeaders: () => headers };
    } catch (error) {
      await close();
      throw error;
    }
  });
}

test('owner saves a typed record that survives restart', { timeout: 210_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Persisted catalog');
  const before = await fx.call('workspace.read_source', { id });
  const admin = await newOwner(fx, id, 'content');
  const newHeight = await createDraft(admin, 'Keyboard', 3, true);
  const quantity = admin.getByRole('spinbutton', { name: /quantity/i });
  const save = admin.getByRole('button', { name: 'Save', exact: true });
  await shot(admin, 'record-editor');
  const actionHeight = await save.evaluate(el => el.getBoundingClientRect().height);
  assert.ok(actionHeight >= 32 && newHeight >= 32, `Tovu action sizing missing: Save ${actionHeight}px, New entry ${newHeight}px`);
  await quantity.fill('8');
  await save.click();
  await admin.getByText(/^Saved · version \d+$/).waitFor();
  await quantity.fill('8.5');
  await save.click();
  await admin.locator('.save-error').waitFor();
  await restartInNewProcess(fx);
  await admin.reload();
  await quantity.waitFor();
  assert.equal(await quantity.inputValue(), '8');
  assert.equal(await admin.getByLabel('Entry title', { exact: true }).inputValue(), 'Keyboard');
  assert.deepEqual(await fx.call('workspace.read_source', { id }), before);
  const offer = admin.waitForResponse(response => response.url().endsWith('/lifecycle') && response.request().method() === 'POST');
  void offer.catch(() => {});
  await admin.getByRole('button', { name: 'Publish', exact: true }).click();
  assert.equal((await offer).status(), 409, 'Publish did not return the owner approval challenge');
  const dialog = admin.getByRole('alertdialog');
  await dialog.waitFor();
  await shot(admin, 'record-publish-confirm');
  const confirmHeight = await dialog.getByRole('button', { name: 'Confirm', exact: true }).evaluate(el => el.getBoundingClientRect().height);
  assert.ok(confirmHeight >= 32, `Tovu confirmation action sizing missing: Confirm ${confirmHeight}px`);
  await decide(admin, 'Confirm');
  await admin.getByRole('button', { name: 'Unpublish', exact: true }).waitFor();
  await quantity.fill('9');
  await save.click();
  await decide(admin, 'Cancel');
  await admin.reload();
  await quantity.waitFor();
  assert.equal(await quantity.inputValue(), '8', 'A declined live save changed the stored record');
  await admin.getByRole('button', { name: 'Unpublish', exact: true }).click();
  await decide(admin, 'Confirm');
  await admin.getByRole('button', { name: 'Publish', exact: true }).waitFor();
  await shot(admin, 'record-editor');
  await admin.getByRole('link', { name: '← Records', exact: true }).click();
  await admin.getByRole('link', { name: 'Keyboard', exact: true }).waitFor();
  await shot(admin, 'records-list');
});

async function recordsEndpoint(fx, id) {
  const backend = await fx.call('workspace.backend_status', { id });
  assert.ok(backend.appUrl, 'generated app has no data endpoint');
  const url = new URL('/api/records', backend.appUrl);
  const response = await fetch(url);
  assert.equal(response.status, 401, 'generated app has no data endpoint or it accepts anonymous reads');
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  return url.href;
}

async function memberOn(fx, id, admin, url) {
  const email = `member-${id}@example.test`, password = newPassword();
  await admin.getByRole('link', { name: 'People', exact: true }).click();
  await admin.getByRole('button', { name: 'Add member', exact: true }).click();
  const form = admin.getByRole('dialog', { name: 'Add member', exact: true });
  await form.getByLabel('Email', { exact: true }).fill(email);
  await form.getByLabel('Password', { exact: true }).fill(password);
  await form.getByRole('button', { name: 'Add member', exact: true }).click();
  await admin.getByText(email, { exact: true }).waitFor();

  const visitor = await fx.page();
  await visitor.goto(new URL('/signin', url).href);
  await shot(visitor, 'member-login');
  await visitor.getByLabel('Email', { exact: true }).fill(email);
  await visitor.getByLabel('Password', { exact: true }).fill(password);
  await visitor.getByRole('button', { name: 'Sign in', exact: true }).click();
  await visitor.waitForURL(new URL('/', url).href);
  return visitor;
}

test('an external link keeps a member signed in', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Member links');
  const admin = await newOwner(fx, id, 'people');
  const recordsUrl = await recordsEndpoint(fx, id);
  const visitor = await memberOn(fx, id, admin, recordsUrl);
  const linkSource = 'https://link-source.example.test/';
  await visitor.route(linkSource, route => route.fulfill({
    contentType: 'text/html',
    body: `<a href="${new URL('/', recordsUrl).href}">Open member area</a>`,
  }));
  await visitor.goto(linkSource);
  await visitor.getByRole('link', { name: 'Open member area' }).click();
  await visitor.getByRole('heading', { name: 'Member area', exact: true }).waitFor({ timeout: 5_000 });
});

test('member sees only their app’s published records', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const a = await makeApp(fx.call, 'Members A');
  await fx.call('workspace.backend_enable', { id: a });
  const aRecords = await recordsEndpoint(fx, a);
  const b = await makeApp(fx.call, 'Members B');
  const aAdmin = await newOwner(fx, a, 'content');
  const bAdmin = await newOwner(fx, b, 'people');
  const bRecords = await recordsEndpoint(fx, b);
  assert.notEqual(new URL(aRecords).hostname, new URL(bRecords).hostname, 'Ports alone do not isolate member cookies');
  assert.notEqual(new URL(aRecords).hostname, new URL(aAdmin.url()).hostname, 'Member and owner cookies must use distinct hosts');
  const anonymous = await fx.page();
  const refused = await anonymous.request.post(new URL('/api/app-backend/' + a + '/admin/members', fx.url).href, {
    headers: { origin: fx.url, 'sec-fetch-site': 'same-origin' }, data: { email: 'other@example.test', password: newPassword() },
  });
  assert.equal(refused.status(), 401, 'Only signed-in owners may provision members');
  await anonymous.close();
  const alice = await memberOn(fx, a, aAdmin, aRecords);
  const bob = await memberOn(fx, b, bAdmin, bRecords);
  assert.equal(new URL(aRecords).origin === new URL(aAdmin.url()).origin, false, 'Generated JS shares the Admin origin');
  assert.equal((await aAdmin.request.get(aRecords)).status(), 401, 'A staff session authorized a member read');
  assert.equal((await bob.request.get(aRecords)).status(), 401, 'The sibling app member session authorized a read');
  const cookies = await alice.context().cookies(aRecords);
  assert.ok(cookies.some(cookie => cookie.httpOnly && cookie.sameSite === 'Lax' && cookie.path === '/'));
  const crossApp = await bob.request.get(aRecords, { headers: { cookie: (await bob.context().cookies(bRecords)).map(c => c.name + '=' + c.value).join('; ') } });
  assert.equal(crossApp.status(), 401, 'Forwarding a sibling session cannot read this app');
  const records = async () => {
    const response = await alice.request.get(aRecords);
    assert.equal(response.status(), 200);
    assert.match(response.headers()['cache-control'], /no-store/);
    return (await response.json()).records;
  };
  await aAdmin.getByRole('link', { name: 'Content', exact: true }).click();
  await createDraft(aAdmin, 'Private draft', 5);
  assert.deepEqual(await records(), []);
  await aAdmin.getByRole('button', { name: 'Publish', exact: true }).click();
  await decide(aAdmin, 'Confirm');
  await aAdmin.getByRole('button', { name: 'Unpublish', exact: true }).waitFor();
  assert.deepEqual(await records(), [{ title: 'Private draft', quantity: 5 }]);
  const db = new DatabaseSync(join(fx.profile, 'private', 'app-backend', a, 'app.sqlite'));
  try {
    db.exec(`WITH RECURSIVE fixture(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM fixture WHERE n < 100)
      INSERT INTO entries
      SELECT 'pagination-' || n, workspace_id, type, 'pagination-' || n, status, 'Pagination ' || n,
        body_json, fields_json, published_at, created_at, updated_at, version, deleted_at
      FROM entries CROSS JOIN fixture WHERE status = 'published'`);
    const listed = await records();
    assert.equal(listed.length, 101);
    assert.ok(listed.some(record => record.title === 'Pagination 100'));
    assert.ok(listed.some(record => record.title === 'Private draft'));
  } finally {
    db.exec("DELETE FROM entries WHERE id LIKE 'pagination-%'");
    db.close();
  }
  await aAdmin.getByRole('spinbutton', { name: /quantity/i }).fill('9');
  await aAdmin.getByRole('button', { name: 'Save', exact: true }).click();
  await decide(aAdmin, 'Cancel');
  assert.deepEqual(await records(), [{ title: 'Private draft', quantity: 5 }]);
  await aAdmin.getByRole('button', { name: 'Unpublish', exact: true }).click();
  await decide(aAdmin, 'Confirm');
  await aAdmin.getByRole('button', { name: 'Publish', exact: true }).waitFor();
  assert.deepEqual(await records(), []);
});

async function decide(tab, decision) {
  const confirmation = tab.getByRole('alertdialog');
  await confirmation.getByRole('button', { name: decision, exact: true }).click();
  await confirmation.waitFor({ state: 'hidden' });
}

test('polish 2: Records renders a styled title link and status badge', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Polish records');
  const admin = await newOwner(fx, id, 'content');
  const recordsUrl = admin.url();
  await createDraft(admin, 'Polish keyboard', 7);
  await admin.goto(recordsUrl);
  const title = admin.getByRole('link', { name: 'Polish keyboard', exact: true });
  await title.waitFor();
  const row = admin.getByRole('row').filter({ has: title });
  await shot(admin, `records-style-${process.env.JENZI_POLISH_PHASE}`);
  const style = await title.evaluate(link => {
    const { color, textDecorationLine } = getComputedStyle(link);
    return { noDefaultUnderline: textDecorationLine === 'none', themeColor: color !== 'rgb(0, 0, 238)' };
  });
  const status = row.getByText(/^draft$/i, { exact: true });
  const paddedBadge = await status.evaluate(el => parseFloat(getComputedStyle(el).paddingInlineStart) > 0);
  assert.deepEqual({ ...style, paddedBadge }, { noDefaultUnderline: true, themeColor: true, paddedBadge: true },
    'Records should display a themed title link and a padded status badge');
});

test('a record saved with only a title can be reopened, even when the title repeats', { timeout: 150_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Unnamed records');
  const admin = await newOwner(fx, id, 'content');
  const recordsUrl = admin.url();
  for (const quantity of ['1', '2']) {
    await admin.goto(recordsUrl);
    await admin.getByRole('link', { name: 'New entry', exact: true }).click();
    await admin.getByLabel('Entry title', { exact: true }).fill('Blue Keyboard');
    await admin.getByRole('spinbutton', { name: /quantity/i }).fill(quantity);
    await admin.getByRole('button', { name: 'Save', exact: true }).click();
    await admin.getByRole('button', { name: 'Publish', exact: true }).waitFor({ timeout: 15_000 });
  }
  await admin.goto(recordsUrl);
  const links = admin.getByRole('link', { name: 'Blue Keyboard', exact: true });
  await links.nth(1).waitFor();
  const slugs = await links.evaluateAll(all => all.map(link => link.closest('tr').cells[1].textContent.trim()));
  assert.deepEqual(slugs.sort(), ['blue-keyboard', 'blue-keyboard-2']);
  await links.first().click();
  await admin.getByRole('button', { name: 'Publish', exact: true }).waitFor({ timeout: 15_000 });
  assert.equal(await admin.getByLabel('Entry title', { exact: true }).inputValue(), 'Blue Keyboard');
});

test('polish 2: Records refreshes in place after an agent creates a draft', { timeout: 150_000 }, async t => {
  const fx = await fixture(t, { selectFixtureModel: true });
  const id = await makeApp(fx.call, 'Live records');
  const admin = await newOwner(fx, id, 'content');
  await admin.getByText('No entries yet in Records.', { exact: true }).waitFor();
  const create = 'collections_entry_create';
  const { results: [result] } = await fx.send(admin, [{
    toolId: create, input: { type: 'records', slug: 'live-keyboard', title: 'Live keyboard', fieldsJson: { ext: { site: { quantity: 7 } } } },
  }], 'Create the draft in this app.');
  assert.equal(toolOutput(result, create).entry.title, 'Live keyboard');
  await admin.getByRole('link', { name: 'Live keyboard', exact: true }).waitFor({ timeout: 8000 }).catch(async () => {
    await shot(admin, `records-refresh-${process.env.JENZI_POLISH_PHASE}`);
    assert.fail('Visible Records is stale after a successful agent write');
  });
  await shot(admin, `records-refresh-${process.env.JENZI_POLISH_PHASE}`);
});

test('chats read and write an app’s records without a local Admin sign-in', { timeout: 150_000 }, async t => {
  const fx = await fixture(t, { selectFixtureModel: true });
  const [id, other] = await Promise.all([makeApp(fx.call, 'Chat records'), makeApp(fx.call, 'Other records')]);
  await Promise.all([id, other].map(app => fx.request('workspace.backend_enable', { id: app })));
  const list = 'collections_entry_list', create = 'collections_entry_create';
  const titles = result => toolOutput(result, list).items.map(entry => entry.title);
  // The app's own chat, away from its Admin page, before any owner password exists.
  const { results: [made, listed] } = await fx.turn([
    { toolId: create, input: { type: 'records', slug: 'chat-record', title: 'Chat record', fieldsJson: { ext: { site: { quantity: 2 } } } } },
    { toolId: list, input: {}, read: true },
  ], id);
  assert.equal(toolOutput(made, create).entry.title, 'Chat record');
  assert.deepEqual(titles(listed), ['Chat record']);
  // The main chat has no app of its own, so the call names one.
  const { results: [named, unnamed] } = await fx.turn([
    { toolId: list, input: { appId: id }, read: true },
    { toolId: list, input: {}, read: true },
  ]);
  assert.deepEqual(titles(named), ['Chat record']);
  assert.ok(unnamed.isError);
  assert.match(JSON.stringify(unnamed.content), /Pass appId from apps\.list/);
  // An app chat can name another app.
  const { results: [foreign] } = await fx.turn([{ toolId: list, input: { appId: id }, read: true }], other);
  assert.deepEqual(titles(foreign), ['Chat record']);
});

test('chats add and list an app’s members without an approval card', { timeout: 150_000 }, async t => {
  const fx = await fixture(t, { selectFixtureModel: true });
  const id = await makeApp(fx.call, 'Chat people');
  await newOwner(fx, id, 'people');
  const email = 'reader@example.test';
  // No approval handler: a card on either call fails the turn.
  const { results: [added, listed] } = await fx.turn([
    { toolId: 'members_create', input: { email, password: newPassword() } },
    { toolId: 'members_list', input: {}, read: true },
  ], id);
  assert.deepEqual(toolOutput(added, 'members_create'), { added: email });
  assert.deepEqual(toolOutput(listed, 'members_list').members.map(member => member.email), [email]);
  proveTool(t, 'members_create', 'opted-in entries');
  proveTool(t, 'members_list', 'opted-in entries');
});

test('the approval to change a published record lists the new values by field', { timeout: 150_000 }, async t => {
  const fx = await fixture(t, { selectFixtureModel: true });
  const id = await makeApp(fx.call, 'Readable approval');
  const admin = await newOwner(fx, id, 'content');
  const create = { toolId: 'collections_entry_create',
    input: { type: 'records', slug: 'desk-lamp', title: 'Desk lamp', fieldsJson: { ext: { site: { quantity: 7 } } } } };
  const { results: [made] } = await fx.send(admin, [create], 'Create the draft in this app.');
  const { entry } = toolOutput(made, 'collections_entry_create');
  async function approve(toolId, input, message) {
    const turn = fx.send(admin, [{ toolId, input }], message);
    const control = approvalOption(admin, 'Allow once');
    await Promise.race([control.waitFor(), turn.then(() => assert.fail(toolId + ' finished without approval'))]);
    await answerApproval(admin, 'Allow once');
    return turn;
  }
  const published = await approve('collections_entry_publish', { id: entry.id, expectedVersion: entry.version }, 'Publish the lamp.');
  const { version } = toolOutput(published.results[0], 'collections_entry_publish').entry;
  const changed = await approve('collections_entry_update',
    { id: entry.id, expectedVersion: version, fieldsJson: { ext: { site: { quantity: 12 } } } }, 'Set the lamp quantity to 12.');
  const card = changed.events.find(({ kind, data }) => kind === 'window' && data.type === 'confirmation' && data.html).data.html;
  assert.match(card, /New quantity/);
  assert.doesNotMatch(card, /(&quot;|&#34;|")(ext|site)(&quot;|&#34;|")\s*:/, 'The card shows the stored JSON shape');
});

test('publish one record from the right app', { timeout: 150_000 }, async t => {
  const fx = await fixture(t, { selectFixtureModel: true });
  const [a, b] = await Promise.all([makeApp(fx.call, 'Publish A'), makeApp(fx.call, 'Publish B')]);
  await fx.request('workspace.backend_enable', { id: a });
  const list = 'collections_entry_list';
  const create = 'collections_entry_create';
  const publish = 'collections_entry_publish';
  const search = { toolId: 'search_tools', input: { query: list }, read: true };
  async function discover(id) {
    const { results: [result] } = await fx.turn([search], id, { message: 'Find the collection tools for this app.' });
    assert.ok(!result.isError, JSON.stringify(result));
    return JSON.parse(result.content.find(block => block.type === 'text').text).some(hit => hit.id === list);
  }
  assert.equal(await discover(a), true, 'entry tools not discoverable for selected app');
  assert.equal(await discover(b), true, 'entry tools are discoverable in the sibling app');

  const aAdmin = await newOwner(fx, a, 'content');
  const bAdmin = await newOwner(fx, b, 'content');
  const ownerRecords = tab => tab.evaluate(async id => {
    const response = await fetch(`/api/app-backend/${id}/admin/entries?type=records`);
    if (!response.ok) throw new Error('Owner records HTTP ' + response.status);
    return (await response.json()).items.map(entry => [entry.status, entry.title, entry.fieldsJson.ext.site.quantity]);
  }, tab === aAdmin ? a : b);
  const context = { toolId: 'shell.page_context', input: {}, read: true };
  const draft = { toolId: create, input: { type: 'records', slug: 'agent-keyboard', title: 'Agent keyboard', fieldsJson: { ext: { site: { quantity: 7 } } } } };
  assert.deepEqual(await ownerRecords(aAdmin), []);
  const { results: [where, made] } = await fx.send(aAdmin, [context, draft], 'Create the draft in this app.');
  assert.equal(toolOutput(where, context.toolId).appId, a);
  const { entry } = toolOutput(made, create);
  assert.equal(entry.status, 'draft');
  const { results: [listed] } = await fx.send(aAdmin, [{ toolId: list, input: { type: 'records' }, read: true }], 'List collection records.');
  assert.ok(toolOutput(listed, list).items.some(item => item.id === entry.id));
  const beforeApproval = [['draft', 'Agent keyboard', 7]];
  assert.deepEqual(await ownerRecords(aAdmin), beforeApproval);
  const action = { toolId: publish, input: { id: entry.id, expectedVersion: entry.version } };
  const foreign = await fx.send(bAdmin, [action], 'Publish a record in this app.');
  assert.ok(foreign.results[0].isError);
  assert.deepEqual(await ownerRecords(aAdmin), beforeApproval);
  assert.deepEqual(await ownerRecords(bAdmin), []);

  async function answer(button) {
    const turn = fx.send(aAdmin, [action], 'Publish the keyboard record.');
    const control = approvalOption(aAdmin, button);
    await Promise.race([control.waitFor(), turn.then(() => assert.fail('Publish completed without owner approval'))]);
    assert.deepEqual(await ownerRecords(aAdmin), beforeApproval, 'The record was published before approval');
    if (button === 'Allow once') await shot(aAdmin, 'agent-publish-confirm');
    await answerApproval(aAdmin, button);
    const { events, results: [result] } = await turn;
    assert.equal(events.filter(({ kind, data }) => kind === 'window' && data.type === 'confirmation' && data.html).length, 1);
    return result;
  }
  await answer('Deny');
  assert.deepEqual(await ownerRecords(aAdmin), beforeApproval);
  const approved = await answer('Allow once');
  assert.equal(toolOutput(approved, publish).entry.status, 'published');
  assert.deepEqual(await ownerRecords(aAdmin), [['published', 'Agent keyboard', 7]]);
  const sibling = await fx.send(bAdmin, [{ toolId: list, input: {}, read: true }], 'List the records in this app.');
  assert.deepEqual(toolOutput(sibling.results[0], list).items, []);
  const [{ appBackendParity, checkParity }, { engineToolCatalog }] = await Promise.all([
    import('../server/tool-parity.ts'), import('../server/project-tools.ts'),
  ]);
  const guide = await readFile(new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/references/app-backend.json', import.meta.url), 'utf8');
  const actions = engineToolCatalog(true, true).filter(({ tool }) => tool.startsWith('collections_entry_') || tool === 'workspace.backend_admin');
  assert.deepEqual(checkParity({ parity: appBackendParity, catalog: actions.map(({ tool }) => tool), guideText: guide + ' tool_gaps_list' }), []);
  for (const entry of [undefined, '', 'agent-keyboard']) {
    const { href } = await fx.call('workspace.backend_admin', { id: a, section: 'content', entry });
    const url = new URL(href, fx.url);
    assert.equal(url.searchParams.get('app'), a);
    assert.equal(url.searchParams.get('entry'), entry ?? null);
  }
  t.diagnostic('Owner checkpoints passed: discovery, draft, cross-app refusal, denial, approved publication and sibling isolation.');
  const aRecords = await recordsEndpoint(fx, a);
  const visitor = await memberOn(fx, a, aAdmin, aRecords);
  const response = await visitor.request.get(aRecords);
  assert.equal(response.status(), 200);
  assert.deepEqual((await response.json()).records, [{ title: 'Agent keyboard', quantity: 7 }]);
  const unpublish = 'collections_entry_unpublish', update = 'collections_entry_update';
  const published = toolOutput(approved, publish).entry;
  const withdrawal = fx.send(aAdmin, [{ toolId: unpublish, input: { id: entry.id, expectedVersion: published.version } }],
    'Unpublish the keyboard record.');
  const allow = approvalOption(aAdmin, 'Allow once');
  await Promise.race([allow.waitFor(), withdrawal.then(() => assert.fail('Unpublish finished without approval'))]);
  assert.deepEqual(await ownerRecords(aAdmin), [['published', 'Agent keyboard', 7]]);
  await answerApproval(aAdmin, 'Allow once');
  const withdrawn = toolOutput((await withdrawal).results[0], unpublish).entry;
  assert.equal(withdrawn.status, 'unpublished');
  assert.equal(withdrawn.id, entry.id);
  const hidden = await visitor.request.get(aRecords);
  assert.equal(hidden.status(), 200);
  assert.deepEqual((await hidden.json()).records, []);

  const { results: [changed, inspected] } = await fx.send(aAdmin, [
    { toolId: update, input: { id: entry.id, expectedVersion: withdrawn.version, title: 'Edited keyboard' } },
    { toolId: list, input: { type: 'records' }, read: true },
  ], 'Rename the unpublished keyboard record and list records.');
  const edited = toolOutput(changed, update).entry;
  assert.equal(edited.id, entry.id);
  assert.ok(edited.version > withdrawn.version);
  assert.equal(edited.title, 'Edited keyboard');
  assert.deepEqual(toolOutput(inspected, list).items, [edited]);
  assert.deepEqual(await ownerRecords(aAdmin), [['unpublished', 'Edited keyboard', 7]]);
  assert.deepEqual(await ownerRecords(bAdmin), []);
  for (const toolId of [create, list, publish, unpublish, update]) proveTool(t, toolId, 'opted-in entries');
});

test('moving an app to Trash releases its member listener', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Member lifecycle');
  await fx.call('workspace.backend_enable', { id });
  const url = await recordsEndpoint(fx, id);
  await fx.call('apps.delete', { id });
  await assert.rejects(fetch(url), /fetch failed/);
  await fx.call('trash.restore', { items: [{ entityType: 'App', entityId: id }] });
  assert.equal((await fx.call('workspace.backend_status', { id })).state, 'stopped');
  await fx.call('workspace.backend_enable', { id });
  await recordsEndpoint(fx, id);
});

test('App Admin preserves a setup conflict and the original status incident', { timeout: 90_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Owner conflict');
  await fx.call('workspace.backend_enable', { id });
  const first = await openAdmin(fx, id);
  const second = await openAdmin(fx, id);
  await second.getByLabel('Owner password', { exact: true }).waitFor();
  await setOwnerPassword(first, newPassword());
  await second.getByLabel('Owner password', { exact: true }).fill(newPassword());
  const refusal = second.waitForResponse(response => response.url().endsWith('/admin/setup'));
  await second.getByRole('button', { name: 'Set owner password', exact: true }).click();
  assert.equal((await refusal).status(), 409);
  await second.getByText('This app already has an owner.', { exact: true }).waitFor();
  const reference = 'ERR-0001-ABCD-0234-CDEF';
  await second.route('**/admin/status', route => route.fulfill({ status: 500, json: { error: {
    code: 'INTERNAL_ERROR', message: 'The route could not complete this step.', requestId: reference,
  } } }));
  await second.reload();
  const failure = second.getByText(/The route could not complete this step/);
  await failure.waitFor();
  assert.equal((await failure.innerText()).split(reference).length, 2);
  const again = second.getByRole('button', { name: 'Try again', exact: true });
  await again.waitFor({ timeout: 5_000 });
  await second.unroute('**/admin/status');
  await again.click();
  await second.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
});

test('backend controls recover after a status refresh failure', { timeout: 90_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Backend status recovery');
  await fx.call('workspace.backend_enable', { id });
  const tab = await fx.page(appAdmin(id, 'database'), { waitUntil: 'commit' });
  const open = tab.getByRole('link', { name: 'Open local Admin', exact: true });
  const stop = tab.getByRole('button', { name: 'Stop local data', exact: true });
  const ready = tab.getByText('Local data ready', { exact: true });
  await open.waitFor();
  let failStatus = true;
  await tab.route('**/api/tools/call', route => {
    if (route.request().postDataJSON()?.tool !== 'workspace.backend_status' || !failStatus) return route.fallback();
    failStatus = false;
    return route.fulfill({ status: 503, json: { error: 'Status temporarily unavailable.' } });
  });

  await stop.click();
  const failure = tab.getByText(/Could not refresh local data status/);
  await failure.waitFor({ timeout: 5_000 });
  assert.match(await failure.innerText(), /BACKEND_STATUS_FAILED/);
  assert.equal(await ready.count(), 0);
  assert.equal(await open.count(), 0);
  assert.equal(await stop.count(), 0);

  await tab.getByRole('button', { name: 'Retry', exact: true }).click();
  await tab.getByText('Local data stopped', { exact: true }).waitFor();
  await tab.getByRole('button', { name: 'Start local data', exact: true }).waitFor();
  assert.equal(await failure.count(), 0);
});

test('backend controls preserve known status when the Admin link fails', { timeout: 90_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Backend Admin recovery');
  await fx.call('workspace.backend_enable', { id });
  const tab = await fx.page(appAdmin(id, 'database'), { waitUntil: 'commit' });
  const open = tab.getByRole('link', { name: 'Open local Admin', exact: true });
  await open.waitFor();
  let failLink = true;
  await tab.route('**/api/tools/call', route => {
    if (route.request().postDataJSON()?.tool !== 'workspace.backend_admin' || !failLink) return route.fallback();
    failLink = false;
    return route.fulfill({ status: 503, json: { error: 'Admin temporarily unavailable.' } });
  });

  await tab.reload({ waitUntil: 'commit' });
  const failure = tab.getByText(/Could not get the local Admin link/);
  await failure.waitFor({ timeout: 5_000 });
  assert.match(await failure.innerText(), /BACKEND_ADMIN_LINK_FAILED/);
  await tab.getByText('Local data ready', { exact: true }).waitFor();
  assert.ok(await tab.getByRole('button', { name: 'Stop local data', exact: true }).isEnabled());
  assert.equal(await open.count(), 0);

  await tab.getByRole('button', { name: 'Retry', exact: true }).click();
  await open.waitFor();
  assert.equal(await failure.count(), 0);
});

test('People recovers from a refused member list without leaving App Admin', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Member list recovery');
  await fx.call('workspace.backend_enable', { id });
  const tab = await openAdmin(fx, id);
  const password = newPassword();
  await setOwnerPassword(tab, password);
  const members = '**/api/app-backend/' + id + '/admin/members';
  await tab.route(members, route => route.fulfill({ status: 503, json: { error: 'Member list temporarily unavailable.' } }));
  await signInOwner(tab, password);

  const main = tab.getByRole('main');
  await main.getByRole('heading', { name: 'People', exact: true }).waitFor();
  await main.getByText(/Member list temporarily unavailable/).waitFor();
  const again = main.getByRole('button', { name: 'Try again', exact: true });
  await again.waitFor({ timeout: 5_000 });
  await tab.unroute(members);
  const loaded = tab.waitForResponse(response => response.url().endsWith('/admin/members') && response.ok());
  await again.click();
  await loaded;
  await again.waitFor({ state: 'hidden' });
  await main.getByRole('button', { name: 'Add member', exact: true }).click();
  const dialog = tab.getByRole('dialog', { name: 'Add member' });
  await dialog.getByRole('textbox', { name: 'Email', exact: true }).waitFor();
  await tab.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
});

test('the Content record list holds Status and Updated in view and retries in its page', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Long record title fixture');
  const tab = await newOwner(fx, id, 'content');
  const title = 'W'.repeat(80);
  await createDraft(tab, title, 1);
  const path = fx.url + appAdmin(id, 'content') + '&local=1';
  const checks = [];
  await tab.setViewportSize({ width: 1024, height: 800 });
  await tab.goto(path);
  const table = tab.getByRole('table');
  await table.getByRole('link', { name: title, exact: true }).waitFor();
  for (const column of ['Status', 'Updated']) {
    const box = await table.getByRole('columnheader', { name: column, exact: true }).boundingBox();
    checks.push([column, box.x + box.width <= 1024]);
  }

  const entries = '**/api/app-backend/' + id + '/admin/entries?*';
  await tab.route(entries, route => route.fulfill({ status: 503, json: { error: 'Record list temporarily unavailable.' } }));
  await tab.reload();
  const retry = tab.getByRole('button', { name: 'Try again', exact: true });
  await retry.waitFor();
  checks.push(['Page title while retry is offered', await tab.getByRole('heading', { name: 'Records', exact: true }).isVisible()]);
  checks.push(['Signed-in controls during failure', await tab.getByRole('button', { name: 'Sign out', exact: true }).isVisible()]);
  await tab.unroute(entries);
  await retry.click();
  await table.getByRole('link', { name: title, exact: true }).waitFor();
  const failures = checks.filter(([, ok]) => !ok);
  assert.deepEqual(failures, []);
});

test('a large integer in stored record fields does not break listing or publishing', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Large quantity');
  const tab = await newOwner(fx, id, 'content');
  await createDraft(tab, 'Large quantity draft', 1);

  // Simulate a draft written before a browser could validate the quantity.
  const db = new DatabaseSync(join(fx.profile, 'private', 'app-backend', id, 'app.sqlite'));
  try {
    const updated = db.prepare("UPDATE entries SET fields_json = ? WHERE slug = ?")
      .run(JSON.stringify({ ext: { site: { quantity: 2 ** 53 } } }), 'large-quantity-draft');
    assert.equal(updated.changes, 1);
  } finally {
    db.close();
  }
  await tab.goto(fx.url + appAdmin(id, 'content') + '&local=1');
  const row = tab.getByRole('row').filter({ hasText: 'Large quantity draft' });
  await row.getByRole('link').click();
  await tab.getByRole('button', { name: 'Publish', exact: true }).click();
  await tab.getByRole('alertdialog').getByRole('button', { name: 'Confirm', exact: true }).click();
  await tab.getByRole('button', { name: 'Unpublish', exact: true }).waitFor();
  await tab.goto(fx.url + appAdmin(id, 'content') + '&local=1');
  await row.getByText('published', { exact: true }).waitFor();
});

test('the Add member form stacks each label above its field and keeps the eye inside the password box', { timeout: 120_000 }, async t => {
  const fx = await fixture(t);
  const id = await makeApp(fx.call, 'Member form layout');
  const admin = await newOwner(fx, id, 'people');
  await admin.getByRole('button', { name: 'Add member', exact: true }).click();
  const dialog = admin.getByRole('dialog', { name: 'Add member', exact: true });
  const password = dialog.getByLabel('Password', { exact: true });
  const [label, input, eye, submit] = await Promise.all([dialog.locator('label[for="member-password"]'), password,
    dialog.getByRole('button', { name: 'Show Password', exact: true }), dialog.getByRole('button', { name: 'Add member', exact: true })]
    .map(locator => locator.boundingBox()));
  assert.ok(label.y + label.height <= input.y + 1, `The Password label sits above its field (${JSON.stringify({ label, input })})`);
  assert.ok(eye.x >= input.x && eye.x + eye.width <= input.x + input.width + 1, 'The show button sits inside the password box');
  assert.ok(submit.y >= input.y + input.height, 'The submit button is below the fields');
});
