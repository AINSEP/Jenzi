import { answerApproval, approvalCard } from './fixtures/chat-approval.mjs';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { listenTcp } from '../server/port-plan.ts';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, join } from 'node:path';
import { mock, test } from 'node:test';
import * as shell from '@jini-ai/platform/shell';
import { expoDependencies } from '../server/starter.ts';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { trashRecord } from '@jenzi/trash/server';

// Stub only the linked web build and the LAN/Metro runner. The shell still serves real web preview URLs,
// maintains real pins and Board credentials, and owns staging and cancellation of the phone session.
mock.module('@jini-ai/platform/shell', { namedExports: { ...shell, async execFileBuffered(command, args, options) {
  if (basename(args[0] ?? '') === 'linked-web-build.mjs') {
    const out = args[2];
    await mkdir(join(out, 'web-assets'), { recursive: true });
    await writeFile(join(out, 'index.html'), '<h1>Stub linked web preview</h1>');
  } else return shell.execFileBuffered(command, args, options);
  return { ok: true, stdout: '', stderr: '' };
} } });

mock.module(new URL('../server/composition/phone-runtime.ts', import.meta.url).href, { namedExports: { bindExpoPhoneRuntime: portPlan => async ({ signal, send, stage }) => {
  const host = '127.0.0.1';
  // Stands in for Metro: the phone preview is a plain server at the QR's host and port, with no path prefix.
  const server = createServer((req, res) => res.writeHead(200).end('Stub phone preview'));
  const { port, stop } = await portPlan.bind('Metro', {
    start: port => listenTcp(server, port, host),
    stop: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }),
  });
  const origin = `http://${host}:${port}`;
  try {
    await stage({ signal });
    await new Promise(resolve => {
      if (signal.aborted) return resolve();
      signal.addEventListener('abort', resolve, { once: true });
      send(origin + '/status');
    });
  } finally {
    await stop();
  }
} } });

const { actionFixture, toolOutput } = await import('./action-fixture.mjs');

test('Trash restores apps, boards and screens and gates an agent’s permanent deletion', { timeout: 120_000 }, async t => {
  const { page, call, send, turn: agent, url, sessionHeaders } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const { id } = await call('apps.create', { name: 'Trash fixture', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Deleted board' });
  const screen = await call('design.screen.add', { id, boardId, title: 'Deleted screen', frame: 'phone', html: '<h1>Restore me</h1>' });
  const tab = await page('/trash');
  tab.on('pageerror', error => t.diagnostic(error.stack ?? String(error)));
  await tab.getByRole('link', { name: 'Dashboard' }).waitFor();
  // The page's code loads on demand, so the navigation is on screen before the page is.
  await tab.getByRole('main').getByRole('heading', { level: 1 }).filter({ hasText: /^Trash/ }).waitFor();
  assert.equal(await tab.getByRole('main').getByRole('heading', { level: 1 }).filter({ hasText: /^Trash/ }).count(), 1, 'The Trash route does not render the Trash screen');
  const toolbar = tab.getByRole('button', { name: /^(Refresh|Refreshing…)$/ }).locator('..');
  assert.equal(await toolbar.evaluate(element => getComputedStyle(element).display), 'flex',
    'Trash controls must use the Tovu toolbar style');
  const item = name => tab.getByRole('row', { name: new RegExp(name) });
  const queueKey = (scope, thread = randomUUID()) => 'jenzi:queue:v1:' + encodeURIComponent(scope) + ':' + thread;
  const queued = JSON.stringify([{ id: 'unsent', text: 'Unsent message' }]);
  const seedQueue = keys => tab.evaluate(({ keys, queued }) => {
    for (const key of keys) localStorage.setItem(key, queued);
  }, { keys, queued });
  const appQueue = queueKey(id, (await call('chat.create', { appId: id })).id);
  const otherQueue = queueKey('agent');
  await seedQueue([appQueue, otherQueue]);
  const restore = async name => {
    await item(name).getByRole('checkbox').check();
    await tab.getByRole('button', { name: 'Restore', exact: true }).click();
    await item(name).waitFor({ state: 'detached' });
  };
  const design = '/design?app=' + id + '&board=' + boardId;
  await tab.goto(url + design);
  const removeScreen = tab.getByRole('button', { name: 'Move screen to Trash' });
  await removeScreen.click();
  // The button goes away once the server confirms the removal.
  await removeScreen.waitFor({ state: 'detached' });
  await tab.goto(url + '/trash');
  if (process.env.JENZI_TEST_SCRATCH_ROOT) {
    await item('Deleted screen').getByRole('checkbox').check();
    await tab.screenshot({ path: join(process.env.JENZI_TEST_SCRATCH_ROOT, 'trash.png') });
  }
  await restore('Deleted screen');
  assert.equal((await call('design.board.open', { id, boardId })).screens[0].id, screen.id);
  await tab.goto(url + design);
  await tab.getByRole('button', { name: 'Move board to Trash' }).click();
  await tab.waitForURL(value => !value.searchParams.has('board'));
  await tab.goto(url + '/trash');
  await restore('Deleted board');
  assert.equal((await call('design.board.open', { id, boardId })).screens.length, 1);
  await tab.goto(url + '/apps');
  await tab.getByRole('button', { name: 'Move app to Trash' }).click();
  await tab.getByRole('alertdialog', { name: /Trash fixture/ }).getByRole('button', { name: 'Move to Trash', exact: true }).click();
  await tab.getByRole('link', { name: 'Trash fixture', exact: true }).waitFor({ state: 'detached' });
  await tab.goto(url + '/trash');
  await restore('Trash fixture');
  assert.equal((await call('apps.list', {}))[0].id, id);
  assert.equal(await tab.evaluate(key => localStorage.getItem(key), appQueue), queued);
  const { results: [moved, listed] } = await agent([
    { toolId: 'apps.delete', input: { id } },
    { toolId: 'trash.list', input: {}, read: true },
  ], undefined, { onApproval: () => 'approve' });
  toolOutput(moved, 'apps.delete');
  assert.ok(!(await call('apps.list', {})).some(app => app.id === id));
  const listing = toolOutput(listed, 'trash.list');
  assert.deepEqual(listing, await call('trash.list', {}));
  assert.equal(listing.items.length, 1);
  const [{ entityType, entityId, subtitle, actorUsername }] = listing.items;
  assert.deepEqual({ subtitle, actorUsername }, { subtitle: 'Web', actorUsername: 'Jenzi assistant' });
  assert.deepEqual({ entityType, entityId }, { entityType: 'App', entityId: id });
  const { results: [restored] } = await agent([{ toolId: 'trash.restore', input: { items: [{ entityType, entityId }] } }]);
  assert.equal(toolOutput(restored, 'trash.restore').restored, 1);
  assert.ok((await call('apps.list', {})).some(app => app.id === id));
  assert.deepEqual((await call('trash.list', {})).items, []);
  for (const toolId of ['apps.delete', 'trash.list', 'trash.restore']) proveTool(t, toolId, 'lobby');
  await call('apps.delete', { id });
  await tab.reload();
  const { items: [{ id: trashId }] } = await call('trash.list', {});
  const outside = await fetch(url + '/api/tools/call', { method: 'POST',
    headers: { ...sessionHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ tool: 'trash.purge', input: { ids: [trashId] } }) });
  assert.equal(outside.status, 403, 'Only the Jenzi window may purge without an approval card');
  assert.equal((await call('trash.list', {})).items.length, 1);
  const turn = send(tab, [{ toolId: 'trash.purge', input: { ids: [trashId] } }]);
  void turn.catch(() => {});
  const card = approvalCard(tab);
  await card.waitFor();
  assert.equal((await call('trash.list', {})).items.length, 1);
  await answerApproval(tab, 'Allow once');
  assert.equal(toolOutput((await turn).results[0], 'trash.purge').purged, 1);
  await tab.reload();
  assert.deepEqual((await call('trash.list', {})).items, []);
  proveTool(t, 'trash.purge', 'lobby');
  const afterAgentPurge = await tab.evaluate(key => localStorage.getItem(key), appQueue);
  const another = await call('apps.create', { name: 'Purge by owner', platform: 'react' });
  const ownerQueues = [queueKey(another.id), queueKey(another.id)];
  await seedQueue(ownerQueues);
  await call('apps.delete', { id: another.id });
  await tab.reload();
  await item('Purge by owner').getByRole('checkbox').check();
  await tab.getByRole('button', { name: 'Delete permanently', exact: true }).click();
  await tab.getByRole('dialog', { name: 'Delete permanently?' }).getByRole('button', { name: 'Delete permanently' }).click();
  await item('Purge by owner').waitFor({ state: 'detached' });
  assert.deepEqual((await call('trash.list', {})).items, []);
  assert.deepEqual(await tab.evaluate(keys => keys.map(key => localStorage.getItem(key)), [...ownerQueues, otherQueue]),
    [null, null, queued]);
  assert.equal(afterAgentPurge, null);
});

test('Trash detaches the React preview already running in another window', { timeout: 90_000 }, async t => {
  const { call, page } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const { id, name } = await call('apps.create', { name: 'Live React removal fixture', platform: 'react' });
  const { revision } = await call('workspace.read_source', { id });
  await call('workspace.write_files', { id, revision, files: { 'web/src/main.jsx': `import {createRoot} from 'react-dom/client';
    createRoot(document.getElementById('root')).render(<h1>Running React fixture</h1>);` } });
  const preview = await page('/live-preview?app=' + id);
  const frame = preview.locator('iframe[title="React app preview"]');
  await frame.contentFrame().getByRole('heading', { name: 'Running React fixture', exact: true }).waitFor();
  const apps = await page('/apps');
  const app = apps.getByRole('link', { name, exact: true });
  await app.locator('..').getByRole('button', { name: 'Move app to Trash' }).click();
  await apps.getByRole('alertdialog', { name: /Live React removal fixture/ }).getByRole('button', { name: 'Move to Trash', exact: true }).click();
  await app.waitFor({ state: 'detached' });
  await frame.waitFor({ state: 'detached' });
  assert.equal((await call('workspace.preview', { id })).artifact, null);
});

test('Trash restores an app with an in-flight preview source capture', { timeout: 30_000 }, async t => {
  const { call, profile, url, sessionHeaders } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const { id } = await call('apps.create', { name: 'Capturing preview', platform: 'react' });
  const appDir = join(profile, id);
  const src = join(appDir, 'files', 'src');
  await mkdir(src, { recursive: true });
  await writeFile(join(src, 'main.jsx'), 'export default function App() { return null; }');
  const entered = Promise.withResolvers();
  const released = Promise.withResolvers();
  const mkdirFinished = Promise.withResolvers();
  const stop = new AbortController();
  const originalWatch = fs.watch;
  const originalMkdir = fsPromises.mkdir;

  // Pause Jini's capture at the recursive mkdir for a source object in its journal.
  // Release it when the shell stops that watcher, regardless of which side of the move it stops on.
  const watch = t.mock.method(fs, 'watch', (path, options, listener) => {
    if (path === join(appDir, 'files')) options.signal.addEventListener('abort', released.resolve, { once: true });
    return originalWatch(path, options, listener);
  });
  const mkdirMock = t.mock.method(fsPromises, 'mkdir', async (path, options) => {
    if (path !== join(appDir, 'history', 'objects')) return originalMkdir(path, options);
    entered.resolve();
    await released.promise;
    try { return await originalMkdir(path, options); }
    finally { mkdirFinished.resolve(); }
  });
  syncBuiltinESMExports();
  t.signal.addEventListener('abort', released.resolve, { once: true });
  try {
    const changes = await fetch(`${url}/api/preview/changes?app=${id}&view=${randomUUID()}`, {
      headers: { ...sessionHeaders(), origin: url }, signal: stop.signal,
    });
    assert.equal(changes.status, 200);
    await entered.promise;
    await call('apps.delete', { id });
    await mkdirFinished.promise;
    const { restored, results } = await call('trash.restore', { items: [{ entityType: 'App', entityId: id }] });
    assert.equal(restored, 1, `Restore after an in-flight capture returned ${JSON.stringify(results)}`);
    assert.ok((await call('apps.list', {})).some(app => app.id === id));
  } finally {
    released.resolve();
    stop.abort();
    watch.mock.restore();
    mkdirMock.mock.restore();
    syncBuiltinESMExports();
  }
});

test('moving or purging an app revokes its running phone session, exports, pins and linked Board URL', { timeout: 120_000 }, async t => {
  const { call, profile, url, sessionHeaders } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const work = join(profile, 'expo');
  for (const sdk of ['sdk-', 'linked-sdk-']) {
    const dir = join(work, sdk + expoDependencies.expo);
    await fakeExpoInstall(dir, { linked: sdk === 'linked-sdk-', cli: 'throw new Error("Unexpected real Expo invocation in Trash fixture");' });
  }
  const status = async target => {
    const response = await fetch(target, { signal: AbortSignal.timeout(5000) });
    await response.body?.cancel();
    return response.status;
  };
  const publish = async (name, platform) => {
    const app = await call('apps.create', { name, platform });
    if (platform === 'expo') {
      const { revision } = await call('workspace.read_source', { id: app.id });
      await call('workspace.write_files', { id: app.id, revision, files: {
        'mobile/src/App.tsx': 'export default function App() { return null; }',
        'core/hooks.ts': 'export const useModel = () => null;',
      } });
    }
    const preview = await call('workspace.preview', { id: app.id });
    assert.equal(preview.error, undefined);
    // A Mobile app has only its phone preview. A Both app publishes its web face.
    if (platform === 'expo') assert.equal(preview.artifact, null);
    else assert.ok(preview.artifact?.webUrl);
    return { app, artifact: preview.artifact };
  };
  const { app: sibling, artifact: siblingArtifact } = await publish('Unrelated preview', 'linked');
  const pins = async () => JSON.parse(await readFile(join(work, 'pins.json'), 'utf8'));
  const leasesFor = (manifest, id) => Object.values(manifest.leases).flatMap(lease => lease.keys).filter(key => key.startsWith(id + '/'));
  for (const [mode, platform] of [['move', 'expo'], ['move', 'linked'], ['purge', 'expo'], ['purge', 'linked']]) {
    await t.test(`${mode} ${platform}`, async () => {
      const { app: { id, name }, artifact } = await publish(`${mode} ${platform} fixture`, platform);
      const viewId = randomUUID();
      const stop = new AbortController();
      try {
        const events = await fetch(`${url}/api/preview/changes?app=${id}&view=${viewId}`, {
          headers: { ...sessionHeaders(), origin: url }, signal: stop.signal,
        });
        assert.equal(events.status, 200);
        const { leaseVersion } = await call('workspace.preview', { id, viewId });
        const phone = await fetch(url + '/api/tools/call', { method: 'POST', signal: stop.signal,
          headers: { ...sessionHeaders(), origin: url, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
          body: JSON.stringify({ tool: 'workspace.phone_preview', input: { id } }) });
        assert.equal(phone.status, 200);
        const reader = phone.body.getReader();
        const { url: phoneUrl } = JSON.parse(new TextDecoder().decode((await reader.read()).value));
        const boardUrl = (artifact?.nativeCommand?.match(/EXPO_PUBLIC_BOARD_API=(\S+)/)?.[1] ?? '') + '/board';
        assert.equal(await status(phoneUrl), 200);
        const before = await pins();
        if (platform === 'linked') {
          assert.equal(await status(artifact.webUrl), 200);
          assert.equal(await status(boardUrl), 200);
          assert.ok(before.lastGood[id], 'Fixture must have a last-good export pin');
          assert.ok(leasesFor(before, id).length, 'Fixture must have a live view pin');
        }

        if (mode === 'move') await call('apps.delete', { id });
        else {
          // Seed a legacy Trash record with its still-running previews, without calling the fixed move path.
          const row = trashRecord('App', id, name, 'owner');
          const holding = join(profile, '.trash-apps');
          await mkdir(holding, { recursive: true });
          await writeFile(join(profile, id, '.jenzi-trash.json'), JSON.stringify({ row, platform }));
          await rename(join(profile, id), join(holding, row.id));
          assert.equal((await call('trash.purge', { ids: [row.id] })).purged, 1);
        }

        assert.ok(!(await call('apps.list', {})).some(app => app.id === id));
        const after = await pins();
        const actual = {
          phoneStillServing: await status(phoneUrl).then(code => code === 200, error => {
            if (error.cause?.code === 'ECONNREFUSED') return false;
            throw error;
          }),
          exportDirExists: await access(join(work, 'exports', id)).then(() => true, error => {
            if (error.code === 'ENOENT') return false;
            throw error;
          }),
          lastGoodPinned: Boolean(after.lastGood[id]),
          leaseCount: leasesFor(after, id).length,
          ...(platform === 'linked' ? { webStatus: await status(artifact.webUrl), boardStatus: await status(boardUrl) } : {}),
        };
        assert.deepEqual(actual, {
          phoneStillServing: false, exportDirExists: false, lastGoodPinned: false, leaseCount: 0,
          ...(platform === 'linked' ? { webStatus: 404, boardStatus: 404 } : {}),
        }, 'App removal must revoke previously issued previews and release their pins');
        assert.equal((await reader.read()).done, true, 'The shell must finish the phone session stream');
        await call('workspace.preview_shown', { id, viewId, leaseVersion });
        assert.deepEqual(leasesFor(await pins(), id), [], 'A delayed view acknowledgment cannot re-pin a removed export');
        assert.deepEqual((await pins()).lastGood[sibling.id], before.lastGood[sibling.id]);
        assert.equal(await status(siblingArtifact.webUrl), 200);
        if (mode === 'move') {
          assert.equal((await call('trash.restore', { items: [{ entityType: 'App', entityId: id }] })).restored, 1);
          if (platform === 'linked') {
            assert.equal(await status(artifact.webUrl), 404, 'Restore must not bring back the old export');
            assert.equal(await status(boardUrl), 404, 'Restore must not revive the old Board token');
          }
        }
      } finally { stop.abort(); }
    });
  }
});

test('The Dashboard delete tool keeps the app until the owner approves moving it to Trash', { timeout: 90_000 }, async t => {
  const { call, turn } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const { id } = await call('apps.create', { name: 'Review this app', platform: 'react' });
  const listed = async () => (await call('apps.list', {})).some(app => app.id === id);
  const step = { toolId: 'apps.delete', input: { id } };
  const denied = await turn([step], undefined, { onApproval: async card => {
    assert.ok(await listed(), 'The app must stay in place while approval is pending');
    assert.match(JSON.stringify(card), /Review this app/);
    return 'deny';
  } });
  assert.equal(denied.approvals, 1, 'The assistant must request approval to move the app');
  assert.ok(await listed(), 'Declining approval keeps the app');
  const allowed = await turn([step], undefined, { onApproval: () => 'approve' });
  assert.equal(allowed.approvals, 1);
  assert.ok(!await listed());
  assert.equal((await call('trash.list', {})).items.filter(item => item.entityId === id).length, 1);
});

// Owner 12-14: an app chat had no tool to move its app to Trash. apps.trash asks first, in both chats, and then moves it.
test('apps.trash moves an app to Trash only after the owner allows it, from the Dashboard chat and from an app chat', { timeout: 90_000 }, async t => {
  const { call, turn } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const listed = async id => (await call('apps.list', {})).some(app => app.id === id);
  const trash = id => ({ toolId: 'apps.trash', input: { id } });
  const { id: lobbyApp } = await call('apps.create', { name: 'Trash by card', platform: 'react' });
  const denied = await turn([trash(lobbyApp)], undefined, { onApproval: async card => {
    assert.ok(await listed(lobbyApp), 'The app moved before the owner answered');
    assert.match(JSON.stringify(card), /Trash by card/);
    return 'deny';
  } });
  assert.equal(denied.approvals, 1);
  assert.ok(await listed(lobbyApp), 'A denied card must leave the app in place');
  const allowed = await turn([trash(lobbyApp)], undefined, { onApproval: () => 'approve' });
  assert.equal(allowed.approvals, 1);
  assert.ok(!await listed(lobbyApp));
  assert.equal((await call('trash.list', {})).items.filter(item => item.entityId === lobbyApp).length, 1);
  proveTool(t, 'apps.trash', 'lobby');
  // Inside the app's own chat, where apps.delete is not offered.
  const { id: ownApp } = await call('apps.create', { name: 'Trash from its own chat', platform: 'react' });
  const own = await turn([trash(ownApp)], ownApp, { onApproval: () => 'approve' });
  assert.equal(own.approvals, 1);
  assert.ok(!await listed(ownApp));
  proveTool(t, 'apps.trash', 'workspace');
});
