import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { Server as TcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { mock, test } from 'node:test';
import * as vite from 'vite';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import * as shellCommands from '@jini-ai/platform/shell';
import * as platformFs from '@jini-ai/platform/fs';
import { newCase } from './browser.mjs';
import { openPreviewFrame } from './preview-frame.fixture.mjs';
import { pressWhenEnabled } from './fixtures/press-when-enabled.mjs';
import { sandboxShell, useFixturePorts } from './sandbox-shell.mjs';
import { expoDependencies } from '../server/starter.ts';
import { fakeExpoInstall } from './fake-expo-install.mjs';

// Same narrow web build seam as trash.test.mjs. Real pins, Board routes, static exports and shell lifecycle.
mock.module('@jini-ai/platform/shell', { namedExports: { ...shellCommands, async execFileBuffered(command, args, options) {
  if (basename(args[0] ?? '') !== 'linked-web-build.mjs') return shellCommands.execFileBuffered(command, args, options);
  const [out, api] = [args[2], args[4]];
  await mkdir(join(out, 'web-assets'), { recursive: true });
  await writeFile(join(out, 'index.html'), `<h1>Web linked export</h1><meta name="board" content="${api}/board">`);
  return { ok: true, stdout: '', stderr: '' };
} } });

let pauseReactCheckpoint, failReactCheckpoint;
mock.module('@jini-ai/platform/fs', { namedExports: { ...platformFs, async writeFileAtomicAsync(input, options) {
  if (failReactCheckpoint && input.filePath.includes('/react-previews/') && input.filePath.includes(`.${failReactCheckpoint}.`)) {
    throw Object.assign(new Error('Fixture could not save this React frame'), { code: 'ENOSPC' });
  }
  if (pauseReactCheckpoint && input.filePath.includes('/react-previews/')) {
    pauseReactCheckpoint.entered.resolve();
    await pauseReactCheckpoint.resume.promise;
  }
  return platformFs.writeFileAtomicAsync(input, options);
} } });

// Fail initialization of the shell HTTP server, after any earlier resources have started.
const embeddedVite = new URL('../server/embedded-vite.ts', import.meta.url).href;
const realEmbeddedVite = await import(embeddedVite);
let failedBoot;
mock.module(embeddedVite, { namedExports: { async startEmbeddedVite(start) {
  if (failedBoot && /\bcreateServer\(/.test(String(start))) throw new Error('Fixture shell Vite startup failed');
  const server = await realEmbeddedVite.startEmbeddedVite(start);
  failedBoot?.staticServers.push(server);
  return server;
} } });

let skipOptimization = false;
mock.module('vite', { namedExports: { ...vite, createServer(options) {
  // Keep the actual Vite HTTP close path with an idle optimizer.
  return vite.createServer(skipOptimization ? { ...options, optimizeDeps: { noDiscovery: true, include: [] } } : options);
} } });

const { startShell } = await import('../server/start.mjs');
const { createApi } = await import('../server/api.ts');
const { createPortPlan } = await import('../server/port-plan.ts');
const { unseal, toolOutput } = await import('./action-fixture.mjs');
const scratch = fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/preview-restart/', import.meta.url));
const ports = '5690-5699';
const buildChannel = channel('jenzi.preview.build');
const boundedFetch = (url, options) => fetch(url, { signal: AbortSignal.timeout(5000), ...options });

async function fixture(t, { scriptedStatus = false, profileParent = scratch, portRange = ports, launch = startShell } = {}) {
  useFixturePorts(t, portRange);
  assert.ok(!process.env.JENZI_SHELL_DATA_DIR, 'Do not run against a configured shell profile');
  await mkdir(profileParent, { recursive: true });
  const data = await mkdtemp(join(profileParent, 'profile-'));
  const sandbox = await sandboxShell(data);
  const launches = join(data, 'launches.jsonl');
  const fixtureRepo = join(data, 'fixture-repo');
  if (scriptedStatus) {
    const script = await readFile(new URL('./fixtures/claude.mjs', import.meta.url), 'utf8');
    await writeFile(join(data, 'discovery-bin', 'claude'), script.replace(/'__LAUNCH_LOG__'/, JSON.stringify(launches)), { mode: 0o700 });
    await copyFile(new URL('./fixtures/claude-live.mjs', import.meta.url), join(data, 'discovery-bin', 'claude-live.mjs'));
    await mkdir(fixtureRepo);
  }
  // Restart exercises a fully provisioned Both app. The locked starter alone now leaves Phone awaiting setup.
  for (const linked of [true, false]) {
    const sdk = join(data, 'expo', (linked ? 'linked-sdk-' : 'sdk-') + expoDependencies.expo);
    await fakeExpoInstall(sdk, { linked, cli: 'throw new Error("Unexpected real Expo invocation");' });
  }
  const builds = [];
  const capture = event => builds.push(event.appId);
  buildChannel.subscribe(capture);
  let shell;
  const contexts = [];
  const start = async () => { shell = await launch({ defaultDataDir: data, port: Number(portRange.split('-')[0]), ...(scriptedStatus && { repoRoot: fixtureRepo }) }); };
  // A page belongs to one launch. Its routes must never read the next shell's credentials.
  async function browserPage() {
    const context = await newCase();
    contexts.push(context);
    const page = await context.newPage();
    await bindShellSession(page.context(), shell);
    return page;
  }
  async function close() {
    try {
      // Native-only cases deliberately start shell shutdown in the same tick as window close.
      await Promise.all(contexts.splice(0).map(context => context.close()));
    } finally {
      const current = shell;
      shell = undefined;
      await current?.close();
    }
  }
  t.after(async () => {
    buildChannel.unsubscribe(capture);
    try { await close(); } finally {
      sandbox.restore();
      await unseal(data);
      await rm(data, { recursive: true, force: true });
    }
  });
  await start();
  const url = shell.url;
  function request(tool, input) {
    return boundedFetch(url + '/api/tools/call', { signal: AbortSignal.timeout(25_000), method: 'POST', headers: {
      ...shell.sessionHeaders(), origin: url, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin',
    }, body: JSON.stringify({ tool, input }) });
  }
  async function call(tool, input) {
    const response = await request(tool, input);
    const body = await response.json();
    assert.equal(response.status, 200, tool + ': ' + (body?.error ?? response.status));
    return body;
  }
  async function open(id, windowId, platform = 'linked') {
    const viewId = randomUUID();
    const query = new URLSearchParams({ app: id, view: viewId, ...(windowId && { window: windowId }) });
    // Bound the handshake only. The live view still needs its stream while other previews build.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const stream = await fetch(`${url}/api/preview/changes?${query}`, {
      headers: { ...shell.sessionHeaders(), origin: url }, signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    assert.equal(stream.status, 200);
    const preview = await call('workspace.preview', { id, viewId });
    if (platform === 'linked') assert.ok(preview.artifact?.webUrl && !('expoUrl' in preview.artifact), preview.error);
    return { ...preview, viewId, offer: () => call('workspace.preview', { id, viewId }),
      shown: (visible = true, leaseVersion = preview.leaseVersion) => call('workspace.preview_shown', { id, viewId, leaseVersion, visible }),
      disconnect: () => stream.body.cancel() };
  }
  async function create(name, limit = 100) {
    const { id } = await call('apps.create', { name, platform: 'linked' });
    if (limit !== 100) await edit(id, limit);
    return id;
  }
  async function edit(id, limit) {
    const path = 'core/logic.ts';
    const { revision, files } = await call('workspace.read_source', { id });
    return call('workspace.write_files', { id, revision, files: {
      [path]: files[path].replace(/maxTitleLength = \d+/, 'maxTitleLength = ' + limit),
    } });
  }
  async function status(id) {
    const target = randomUUID();
    const step = { toolId: 'workspace.preview_status', input: {}, read: true, target };
    await call('agent.reply', { id, prompt: 'Fixture tool calls ' + Buffer.from(JSON.stringify([step])).toString('base64url'),
      selection: { agentId: 'claude', model: 'claude-sonnet-fixture' }, preferSubagents: false });
    const rows = (await readFile(launches, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(row => row.target === target);
    assert.deepEqual(rows.map(({ toolId, input }) => ({ toolId, input })), [{ toolId: step.toolId, input: {} }]);
    return toolOutput(rows[0].result, step.toolId);
  }
  function postShot(requestId, viewId, bytes) {
    const query = new URLSearchParams({ request: requestId, view: viewId });
    return boundedFetch(url + '/api/design/preview-shot?' + query, { method: 'POST', headers: {
      ...shell.sessionHeaders(), origin: url, 'sec-fetch-site': 'same-origin', 'content-type': 'application/octet-stream',
    }, body: bytes });
  }
  return { data, url, browserPage, start, close, request, postShot, sessionHeaders: () => shell.sessionHeaders(), closePreviewWindow: id => shell.closePreviewWindow(id),
    async restart() { await close(); await start(); assert.equal(shell.url, url); }, call, create, edit, open, status, builds };
}

async function exportHtml(url) {
  const response = await boundedFetch(url).catch(error => {
    assert.fail(`Expected the old export URL before any on-demand build, got ${error.cause?.code ?? error.message}`);
  });
  assert.equal(response.status, 200, 'The old export URL must serve its prior artifact');
  return response.text();
}

async function boardRoute({ webUrl, nativeCommand }) {
  const web = await exportHtml(webUrl);
  assert.match(web, /Web linked export/);
  const route = web.match(/name="board" content="([^"]+)"/)?.[1];
  assert.ok(route && route === nativeCommand?.match(/EXPO_PUBLIC_BOARD_API=(\S+)/)?.[1] + '/board', 'Web and phone use the same Board route');
  return route;
}

async function board(url, title) {
  const response = await boundedFetch(url, title && { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'add', title }) });
  return { status: response.status, body: await response.text() };
}

const pair = ({ webUrl, nativeCommand, revision }) => ({ webUrl, nativeCommand, revision });

test('Two active linked apps regain the same preview pairs when the isolated shell restarts.', { timeout: 90_000 }, async t => {
  const f = await fixture(t);
  const first = await f.create('First linked', 8);
  const second = await f.create('Second linked', 20);
  const inactive = await f.create('Inactive linked');
  const a = await f.open(first);
  const b = await f.open(second);
  const anotherA = await f.open(first);
  const c = await f.open(inactive);
  await a.shown(); await b.shown(); await anotherA.shown(); await c.shown();
  await anotherA.shown(false); // One hidden view must not clear First's shown export.
  await c.shown(false); // Last deliberate hide clears restart intent, even with a cached build.
  const routes = await Promise.all([a, b, c].map(({ artifact }) => boardRoute(artifact)));
  assert.equal(new Set(routes).size, 3);
  assert.notEqual(a.artifact.webUrl, b.artifact.webUrl);
  const newer = await f.edit(first, 50); // Publish but do not show a newer export.
  assert.notEqual(newer.revision.revisionId, a.artifact.revision);
  const before = f.builds.length;
  await b.disconnect(); // A lost stream is not a stop.
  await f.restart();

  assert.deepEqual(await Promise.all([a, b].map(({ artifact }) => boardRoute(artifact))), routes.slice(0, 2));
  assert.equal((await board(routes[0], 'too long for A')).status, 400, 'Restore the shown export’s Board rule, not the latest build’s');
  assert.equal((await board(routes[0], 'only A')).status, 200);
  assert.equal((await board(routes[1], 'only B')).status, 200);
  assert.match((await board(routes[0])).body, /only A/);
  assert.doesNotMatch((await board(routes[1])).body, /only A/);
  assert.equal((await board(routes[2])).status, 404, 'Inactive linked Board route was not restored');
  assert.equal((await boundedFetch(c.artifact.webUrl)).status, 404, 'Inactive linked export was not restored');

  for (const [id, prior] of [[first, a], [second, b]]) {
    const reconnected = await f.open(id);
    assert.deepEqual(pair(reconnected.artifact), pair(prior.artifact));
    await reconnected.shown();
    assert.deepEqual(pair((await f.open(id)).artifact), pair(prior.artifact), 'Reload keeps the exact pair');
  }
  const page = await f.browserPage();
  await page.route('**/*', route => /^http:\/\/127\.0\.0\.1:569\d\//.test(route.request().url()) ? route.fallback() : route.abort());
  const web = await openPreviewFrame(page, f.url, b.artifact.webUrl);
  await web.getByRole('heading', { name: 'Web linked export' }).waitFor({ timeout: 10_000 });
  await page.context().close();
  assert.equal(f.builds.length, before, 'Restore and reconnect must not build');
});

test('Restart refuses a stale preview record or a foreign listener on a recorded port.', { timeout: 90_000 }, async t => {
  const f = await fixture(t);
  const good = await f.create('Healthy linked');
  const stale = await f.create('Stale linked');
  const a = await f.open(good);
  const b = await f.open(stale);
  await a.shown(); await b.shown();
  const route = await boardRoute(a.artifact);
  const staleRoute = await boardRoute(b.artifact);
  const builds = f.builds.length;
  const waitForError = async (id, expected) => {
    const result = await f.call('workspace.preview', { id });
    assert.match(result.error ?? '(no error)', expected);
    assert.equal(result.artifact, null, 'Refused restoration must not offer any URL');
    assert.equal(f.builds.length, builds, 'Refused restoration must not build');
  };

  await f.close();
  await unlink(join(f.data, 'expo', 'exports', new URL(b.artifact.webUrl).pathname));
  await f.start();
  await waitForError(stale, /unavailable/i);
  assert.equal(await boardRoute(a.artifact), route, 'A bad export must not mask the healthy app');
  assert.equal((await board(staleRoute)).status, 404);

  await f.close();
  const foreign = createServer((_req, res) => res.end('foreign fixture'));
  const foreignOrigin = new URL(a.artifact.webUrl).origin;
  foreign.listen(Number(new URL(foreignOrigin).port), '127.0.0.1');
  await once(foreign, 'listening');
  const stopForeign = () => new Promise(resolve => { foreign.close(resolve); foreign.closeAllConnections(); });
  try {
    await f.start();
    await waitForError(good, /conflict/i);
    assert.equal(await (await boundedFetch(a.artifact.webUrl)).text(), 'foreign fixture');
    await assert.rejects(boundedFetch(route), error => error.cause?.code === 'ECONNREFUSED', 'The first bind was released');
  } finally { await stopForeign(); }

  await f.restart();
  assert.equal(await boardRoute(a.artifact), route);
  assert.equal((await board(route)).status, 200);
  assert.equal((await board(staleRoute)).status, 404);
  assert.deepEqual(pair((await f.open(good)).artifact), pair(a.artifact));
  await waitForError(stale, /unavailable/i);
});

test('An inconsistent saved linked export cannot hide a healthy app on restart.', { timeout: 90_000 }, async t => {
  const f = await fixture(t);
  const bad = await f.create('Inconsistent linked');
  const good = await f.create('Healthy linked');
  const a = await f.open(bad);
  const b = await f.open(good);
  await a.shown(); await b.shown();
  const healthyBoard = await boardRoute(b.artifact);
  await f.close();

  const manifest = join(f.data, 'expo', 'pins.json');
  const pins = JSON.parse(await readFile(manifest, 'utf8'));
  const badRecord = pins.activeLinked[bad];
  const goodRecord = pins.activeLinked[good];
  const end = Number(ports.split('-')[1]);
  const unused = [end - 2, end - 1, end].find(port => ![goodRecord.listeners.staticPort, goodRecord.listeners.apiPort].includes(port));
  assert.ok(unused);
  badRecord.listeners.staticPort = unused;
  badRecord.token = goodRecord.token;
  await writeFile(manifest, JSON.stringify(pins), { mode: 0o600 });
  await f.start();

  assert.equal(await boardRoute(b.artifact), healthyBoard, 'The healthy pair must survive an unrelated bad record');
  assert.equal((await board(healthyBoard, 'healthy')).status, 200);
  assert.equal((await boundedFetch(a.artifact.webUrl)).status, 404);
  const refused = await f.call('workspace.preview', { id: bad });
  assert.equal(refused.artifact, null);
  assert.match(refused.error, /unavailable/i);
});

test('A failed shell startup releases both restored linked listeners.', { timeout: 90_000 }, async t => {
  const f = await fixture(t);
  const id = await f.create('Linked before failed boot');
  const view = await f.open(id);
  await view.shown();
  const route = await boardRoute(view.artifact);
  await f.close();

  const captured = { staticServers: [] };
  const servers = new Set();
  const listen = TcpServer.prototype.listen;
  // Capture fixture-owned handles so even the failing version can release them after the assertion.
  TcpServer.prototype.listen = function (...args) {
    servers.add(this);
    return listen.apply(this, args);
  };
  failedBoot = captured;
  try {
    await assert.rejects(f.start(), /Fixture shell Vite startup failed/);
    const outcomes = await Promise.allSettled([view.artifact.webUrl, route].map(url => boundedFetch(url)));
    assert.deepEqual(outcomes.map(result => result.status === 'rejected' ? result.reason.cause?.code : result.value.status),
      ['ECONNREFUSED', 'ECONNREFUSED'], 'Failed shell startup must release the restored Web and Board ports');
  } finally {
    failedBoot = undefined;
    TcpServer.prototype.listen = listen;
    await Promise.allSettled(captured.staticServers.map(server => server.close()));
    await Promise.all([...servers].map(server => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections?.();
    })));
  }
});

test('Quitting immediately after a deliberate native preview close does not restore it.', { timeout: 90_000 }, async t => {
  const f = await fixture(t);
  const id = await f.create('Linked before deliberate close');
  const nativeWindow = randomUUID();
  const view = await f.open(id, nativeWindow);
  await view.shown();
  await boardRoute(view.artifact);

  // Electron sends the close notification without waiting for the disk write before quit.
  const closing = f.closePreviewWindow(nativeWindow);
  await Promise.allSettled([closing, f.close()]);
  await f.start();
  await assert.rejects(boundedFetch(view.artifact.webUrl), error => error.cause?.code === 'ECONNREFUSED',
    'A deliberate close must be durable even if quit starts before the disk write');
});

async function reactApp(f, name) {
  const { id } = await f.call('apps.create', { name, platform: 'react' });
  await reactEdit(f, id, name);
  return id;
}

async function reactEdit(f, id, heading) {
  const { revision } = await f.call('workspace.read_source', { id });
  await f.call('workspace.write_files', { id, revision, files: { 'web/src/main.jsx':
    `import { createRoot } from 'react-dom/client'; createRoot(document.getElementById('root')).render(<h1>{${JSON.stringify(heading)}}</h1>);` } });
}

async function reactPage(f) {
  const page = await f.browserPage();
  await page.route('**/*', route => route.request().url().startsWith(f.url + '/') ? route.fallback() : route.abort());
  const frame = page.frameLocator('iframe[title="React app preview"]');
  return { page, frame };
}

const pinsPath = f => join(f.data, 'expo', 'pins.json');
const blobPath = (f, row) => join(f.data, 'react-previews', `${row.appId}.${row.key}.${row.digest}.html`);
const readReactRows = async f => JSON.parse(await readFile(pinsPath(f), 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return '{}';
})).activeReact ?? {};

test('React restart never writes its bundled HTML into the shell public tree', {
  timeout: 45_000,
  skip: process.env.JENZI_TEST_STATIC_PROFILE !== '1' && 'requires an isolated checkout inside verification scratch',
}, async t => {
  const profileParent = fileURLToPath(new URL('../public/', import.meta.url));
  assert.match(profileParent, /\/ADS-memory\/\.local-artifacts\/[^/]+\/[^/]+\/apps\/shell\/public\/$/);
  const f = await fixture(t, { profileParent });
  const id = await reactApp(f, 'Private rendered frame');
  const view = await f.open(id, undefined, 'react');
  assert.match(view.artifact.html, /Private rendered frame/);
  await view.shown();
  const savedFiles = await readdir(join(f.data, 'react-previews')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  assert.deepEqual(savedFiles, [], 'A shown React frame must not create a saved HTML asset inside the shell public tree');
});

test('React restart sweeps a saved frame whose app no longer exists', { timeout: 45_000 }, async t => {
  const f = await fixture(t);
  const removed = await reactApp(f, 'Removed outside Jenzi');
  const healthy = await reactApp(f, 'Still present in Jenzi');
  for (const id of [removed, healthy]) {
    const view = await f.open(id, undefined, 'react');
    await view.shown();
  }
  await f.close();
  const saved = await readReactRows(f);
  await rename(join(f.data, removed), join(f.data, 'removed-app'));
  await f.start();
  assert.equal(Object.hasOwn(await readReactRows(f), removed), false, 'An absent app must not retain a React checkpoint or its disk budget');
  if (saved[removed]) await assert.rejects(readFile(blobPath(f, saved[removed])), { code: 'ENOENT' });
  const { artifact } = await f.call('workspace.preview', { id: healthy });
  assert.match(artifact.html, /Still present in Jenzi/);
  if (saved[healthy]) assert.equal(artifact.key, saved[healthy].key);
});

test('React restart does not keep a closed checkpoint if saving the surviving view fails', { timeout: 45_000 }, async t => {
  const f = await fixture(t);
  const id = await reactApp(f, 'Survivor cannot be saved');
  const survivor = await f.open(id, undefined, 'react');
  failReactCheckpoint = survivor.artifact.key;
  t.after(() => { failReactCheckpoint = undefined; });
  const refused = await survivor.shown();
  await reactEdit(f, id, 'This saved view closes');
  const closing = await f.open(id, undefined, 'react');
  await closing.shown();
  const saved = (await readReactRows(f))[id];
  if (saved) {
    assert.match(refused.error, /not saved for restart/);
    assert.equal(saved.key, closing.artifact.key);
  }
  await closing.shown(false);
  await f.restart();
  assert.equal((await readReactRows(f))[id], undefined, 'A failed survivor write must not leave the deliberately closed frame as the restart checkpoint');
  if (saved) await assert.rejects(readFile(blobPath(f, saved)), { code: 'ENOENT' });
});

test('React restart builds the app again when the newest shown frame could not be saved', { timeout: 45_000 }, async t => {
  const f = await fixture(t);
  const id = await reactApp(f, 'Older saved frame');
  const older = await f.open(id, undefined, 'react');
  await older.shown();
  assert.equal((await readReactRows(f))[id]?.key, older.artifact.key);
  await reactEdit(f, id, 'Newest shown frame');
  const newest = await f.open(id, undefined, 'react');
  failReactCheckpoint = newest.artifact.key;
  t.after(() => { failReactCheckpoint = undefined; });
  assert.match((await newest.shown()).error, /not saved for restart/);
  await f.restart();
  const { artifact } = await f.call('workspace.preview', { id });
  assert.match(artifact.html, /Newest shown frame/, 'A restart must not show the frame from before the edit');
});

test('React reopens the last shown frame after a newer unseen edit', { timeout: 90_000 }, async t => {
  const f = await fixture(t);
  const id = await reactApp(f, 'Shown A');
  const a = await f.open(id, undefined, 'react');
  assert.match(a.artifact.html, /Shown A/);
  await a.shown();
  await reactEdit(f, id, 'Unseen B');
  const b = await a.offer();
  assert.match(b.artifact.html, /Unseen B/);
  assert.notEqual(b.artifact.revision, a.artifact.revision);
  await a.disconnect();

  const deps = join(f.data, id, 'deps');
  await mkdir(deps, { recursive: true });
  await writeFile(join(deps, 'package.json'), '{"dependencies":{}}');
  const paths = [join(f.data, id, 'files', 'web', 'src', 'main.jsx'), join(deps, 'package.json')];
  const readInputs = () => Promise.all(paths.map(path => readFile(path, 'utf8')));
  const inputs = await readInputs();
  const before = [...f.builds];
  await f.restart();
  const restored = await f.call('workspace.preview', { id });
  assert.equal(restored.artifact?.key, a.artifact.key, 'First read after restart must offer shown A’s key, not a build of unseen B');
  assert.deepEqual(restored.artifact, a.artifact, 'Restore the original revision and exact HTML bundle');
  const { page, frame } = await reactPage(f);
  const route = f.url + '/workspace?app=' + id;
  await page.goto(route);
  await frame.getByRole('heading', { name: 'Shown A' }).waitFor();
  assert.equal(await page.locator('iframe[title="React app preview"]').getAttribute('sandbox'), 'allow-scripts allow-forms allow-downloads');
  await page.reload();
  await frame.getByRole('heading', { name: 'Shown A' }).waitFor();
  assert.deepEqual(f.builds, before, 'Boot, first read and re-entry do not build');
  assert.deepEqual(await readInputs(), inputs, 'Restore does not rewrite sources or dependency metadata');
  await pressWhenEnabled(page.getByRole('button', { name: 'Run build' }));
  await frame.getByRole('heading', { name: 'Unseen B' }).waitFor();
  assert.equal((await f.call('workspace.preview', { id })).artifact.revision, b.artifact.revision);
});

test('Corrupt React artifacts stay unavailable while healthy apps restore', { timeout: 90_000 }, async t => {
  const f = await fixture(t);
  const bad = await reactApp(f, 'Corrupt React');
  const foreign = await reactApp(f, 'Wrong app key');
  const healthy = await reactApp(f, 'Healthy React');
  const linked = await f.create('Linked with React');
  const views = [];
  for (const id of [bad, foreign, healthy, linked]) {
    const view = await f.open(id, undefined, id === linked ? 'linked' : 'react');
    await view.shown();
    views.push(view);
  }
  const boardUrl = await boardRoute(views[3].artifact);
  await f.close();

  const pins = JSON.parse(await readFile(pinsPath(f), 'utf8'));
  // Inject faults when the feature exists. On Cut 1 reach the same post-restart refusal assertion.
  if (pins.activeReact) {
    await writeFile(blobPath(f, pins.activeReact[bad]), 'not the saved HTML');
    pins.activeReact[foreign] = { ...pins.activeReact[foreign], key: pins.activeReact[healthy].key };
    await writeFile(pinsPath(f), JSON.stringify(pins));
  }
  const before = [...f.builds];
  await f.start();
  for (const id of [bad, foreign]) {
    const preview = await f.open(id, undefined, 'react');
    assert.match(preview.error ?? '(no error)', /unavailable/i, 'Bad saved React frame must report unavailable instead of rebuilding');
    assert.equal(preview.artifact, null);
  }
  assert.ok(pins.activeReact, 'The corrupt and wrong-app fixtures must have had persisted records');
  assert.equal(await boardRoute(views[3].artifact), boardUrl);
  assert.equal((await board(boardUrl)).status, 200);
  assert.deepEqual((await f.open(healthy, undefined, 'react')).artifact, views[2].artifact);
  const { page, frame } = await reactPage(f);
  await page.goto(f.url + '/workspace?app=' + healthy);
  await frame.getByRole('heading', { name: 'Healthy React' }).waitFor();
  assert.deepEqual(f.builds, before, 'Integrity refusals and healthy restores must not compile');
  await f.close();
  assert.ok(page.isClosed(), 'A preview page must not keep routing requests after its shell closes');
});

test('Only the last deliberate React close clears restart intent, even racing quit', { timeout: 90_000 }, async t => {
  const f = await fixture(t, { scriptedStatus: true });
  const id = await reactApp(f, 'Surviving frame');
  const never = await reactApp(f, 'Offered but never shown');
  await f.open(never, undefined, 'react');
  const a = await f.open(id, undefined, 'react');
  await a.shown();
  await reactEdit(f, id, 'Closing frame');
  const b = await f.open(id, undefined, 'react');
  const next = await b.offer();
  await b.shown(true, next.leaseVersion);
  await b.shown(true); // Stale offer cannot supersede the frame actually acknowledged.
  await b.shown(false, next.leaseVersion);
  await b.shown(true, next.leaseVersion); // A delayed duplicate cannot reopen a hidden frame.

  const before = [...f.builds];
  await f.restart();
  const nativeWindow = randomUUID();
  const surviving = await f.open(id, nativeWindow, 'react');
  assert.equal(surviving.artifact?.key, a.artifact.key, 'Closing a view must restore the surviving shown frame, not the newer closed frame');
  await surviving.shown();
  await Promise.all([f.closePreviewWindow(nativeWindow), f.close()]);
  await f.start();
  for (const closed of [id, never]) {
    const status = await f.status(closed);
    assert.equal(status.lastBuild, null, 'No boot seed for the last deliberately closed or never-shown app');
    assert.equal(status.shownRevision, null);
  }
  assert.deepEqual(f.builds, before, 'Read-only status after a deliberate close never builds');
  assert.deepEqual(await readdir(join(f.data, 'react-previews')), [], 'The last close would leave no owned blob');

  const { page, frame } = await reactPage(f);
  const shown = page.waitForResponse(response => response.ok() && response.url().endsWith('/api/tools/call') &&
    response.request().postDataJSON()?.tool === 'workspace.preview_shown' && response.request().postDataJSON().input.visible === true);
  await page.goto(f.url + '/live-preview?app=' + id);
  await frame.getByRole('heading', { name: 'Closing frame' }).waitFor();
  await shown;
  // Stop the destination workspace from legitimately showing a new frame after Return.
  await page.route(f.url + '/workspace?app=' + id, route => route.fulfill({ body: 'Returned to Jenzi' }));
  await page.getByRole('button', { name: 'Return to Jenzi' }).click();
  await page.waitForURL('**/workspace?app=' + id);
  await f.restart();
  assert.equal((await f.status(id)).lastBuild, null, 'Browser Return also clears the restart seed');

  const racingWindow = randomUUID();
  const pending = await f.open(id, racingWindow, 'react');
  const pause = { entered: Promise.withResolvers(), resume: Promise.withResolvers() };
  pauseReactCheckpoint = pause;
  const ack = Promise.allSettled([pending.shown()]);
  let closed;
  try {
    await Promise.race([pause.entered.promise, ack.then(() => assert.fail('React acknowledgement did not reach the atomic checkpoint write'))]);
    closed = Promise.all([f.closePreviewWindow(racingWindow), f.close()]);
  } finally {
    pause.resume.resolve();
    pauseReactCheckpoint = undefined;
    await ack;
  }
  await closed;
  await f.start();
  assert.equal((await f.status(id)).lastBuild, null, 'Native Return racing the first shown write must not leave a boot seed');
});

test('Linked static and Board API listeners both restore on budget', { timeout: 90_000 }, async t => {
  const f = await fixture(t, { portRange: '5700-5709' });
  const id = await f.create('Linked restore timing');
  const view = await f.open(id);
  const url = await boardRoute(view.artifact);
  await view.shown();
  await f.close();
  const start = performance.now();
  await f.start();
  const [html, records] = await Promise.all([exportHtml(view.artifact.webUrl), board(url)]);
  assert.match(html, /Web linked export/);
  assert.equal(records.status, 200);
  assert.ok(JSON.parse(records.body));
  const elapsed = Math.round(performance.now() - start);
  t.diagnostic('Linked static and Board restore: ' + elapsed + ' ms ' + (elapsed > 1000 ? '>' : '≤') + ' 1000 ms provisional');
});

// This case has a fake renderer calling the production API, so it can restart without Vite.
async function startScreenshotApi({ defaultDataDir, port }) {
  const origin = 'http://127.0.0.1:' + port;
  const api = await createApi({ origin, portPlan: createPortPlan(port), dataDir: defaultDataDir,
    repoRoot: fileURLToPath(new URL('../../../', import.meta.url)), folderPicker: async () => undefined });
  const server = createServer((request, response) => api.handle(request, response, () => response.writeHead(404).end()));
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return { url: origin, sessionHeaders: api.sessionHeaders, async close() {
    await api.close();
    await new Promise(resolve => server.close(resolve));
  } };
}

async function claimScreenshot(f, viewer) {
  const key = randomUUID();
  const response = await boundedFetch(f.url + '/api/workspace-events', { method: 'POST', headers: {
    ...f.sessionHeaders(), origin: f.url, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin',
  }, body: JSON.stringify({ subscriptions: [{ ...viewer, key, topic: 'preview-shot' }] }) });
  assert.equal(response.status, 200);
  for await (const frame of decodeSseStream({ source: response.body })) {
    if (frame.event !== 'update') continue;
    const update = JSON.parse(frame.data);
    if (update.key === key) return update.value;
  }
  assert.fail('The preview viewer did not receive a screenshot claim.');
}

test('an in-flight preview screenshot ends on restart and a retry claims a fresh job', { timeout: 45_000 }, async t => {
  const f = await fixture(t, { portRange: '5650-5659', profileParent: tmpdir(), launch: startScreenshotApi });
  const { id } = await f.call('apps.create', { name: 'Screenshot restart', platform: 'react' });
  const { revision } = await f.call('workspace.read_source', { id });
  await f.call('workspace.write_files', { id, revision, files: {
    'web/src/main.jsx': "document.getElementById('root').textContent = 'Capture me';",
  } });
  const { id: boardId } = await f.call('design.board.create', { id, title: 'Restart' });
  const initialBuilds = f.builds.length;
  const viewer = { id, viewId: randomUUID(), windowId: randomUUID() };
  const capture = () => f.request('design.preview.capture', { id, boardId, name: 'Fresh' });
  const pending = capture();
  void pending.catch(() => {});
  const abandoned = await claimScreenshot(f, viewer);
  const closing = f.close();
  void closing.catch(() => {});
  const interrupted = await pending;
  assert.equal(interrupted.status, 503);
  assert.match((await interrupted.json()).error, /restart.*(retry|try again)/i);

  await closing;
  await f.start();
  const retried = capture();
  void retried.catch(() => {});
  const fresh = await claimScreenshot(f, viewer);
  assert.notEqual(fresh.requestId, abandoned.requestId);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSwQAAAAASUVORK5CYII=', 'base64');
  const expired = await f.postShot(abandoned.requestId, viewer.viewId, png);
  assert.equal(expired.status, 409);
  assert.equal((await f.postShot(fresh.requestId, viewer.viewId, png)).status, 200);
  assert.equal((await retried).status, 200);
  assert.deepEqual((await f.call('design.board.open', { id, boardId })).assets.map(asset => asset.name), ['Fresh']);
  assert.equal(f.builds.length, initialBuilds, 'Retry uses the existing preview revision');
});

test('production shell shutdown sends the pending capture reply before Vite closes its sockets', { timeout: 45_000 }, async t => {
  skipOptimization = true;
  t.after(() => { skipOptimization = false; });
  const f = await fixture(t, { portRange: '5650-5659', profileParent: tmpdir() });
  const { id } = await f.call('apps.create', { name: 'Shutdown capture', platform: 'react' });
  const { id: boardId } = await f.call('design.board.create', { id, title: 'Shutdown' });
  const viewer = { id, viewId: randomUUID(), windowId: randomUUID() };
  const pending = f.request('design.preview.capture', { id, boardId });
  void pending.catch(() => {});
  await claimScreenshot(f, viewer);
  const closing = f.close();
  void closing.catch(() => {});
  const response = await pending;
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /restart.*try again/i);
  await closing;
});

test('an interrupted Design upload receives a retry response during shutdown', { timeout: 45_000 }, async t => {
  skipOptimization = true;
  t.after(() => { skipOptimization = false; });
  const f = await fixture(t, { portRange: '5650-5659', profileParent: tmpdir() });
  const { id } = await f.call('apps.create', { name: 'Interrupted upload', platform: 'react' });
  const { id: board } = await f.call('design.board.create', { id, title: 'Shutdown' });
  const upload = httpRequest(f.url + '/api/design/asset?' + new URLSearchParams({ app: id, board }), {
    method: 'POST', signal: AbortSignal.timeout(5000), headers: {
      ...f.sessionHeaders(), origin: f.url, 'sec-fetch-site': 'same-origin',
      'content-type': 'application/octet-stream', 'content-length': '100', expect: '100-continue',
    },
  });
  t.after(() => upload.destroy());
  const continued = once(upload, 'continue');
  const response = once(upload, 'response');
  void response.catch(() => {});
  upload.flushHeaders();
  await continued;
  upload.write(Buffer.from([1]));
  const closing = f.close();
  void closing.catch(() => {});
  const [reply] = await response;
  assert.equal(reply.statusCode, 503);
  const chunks = [];
  for await (const chunk of reply) chunks.push(chunk);
  assert.match(JSON.parse(Buffer.concat(chunks)).error, /restart.*try again/i);
  await closing;
});

test('a retired lease cannot send an error from a different build of the same revision', { timeout: 45_000 }, async t => {
  const f = await fixture(t, { portRange: '5650-5659', profileParent: tmpdir(), launch: startScreenshotApi });
  const { id } = await f.call('apps.create', { name: 'Preview report build', platform: 'react' });
  const { revision } = await f.call('workspace.read_source', { id });
  await f.call('workspace.write_files', { id, revision, files: { 'web/src/main.jsx': 'document.body.textContent = "Preview";' } });
  const view = await f.open(id, randomUUID(), 'react');
  t.after(() => view.disconnect().catch(() => {}));
  await f.call('workspace.refresh_preview', { id });
  const next = await view.offer();
  assert.equal(next.artifact.revision, view.artifact.revision);
  assert.notEqual(next.artifact.key, view.artifact.key);
  const input = { id, viewId: view.viewId, leaseVersion: view.leaseVersion, revision: view.artifact.revision,
    artifactKey: view.artifact.key, report: { kind: 'error', message: 'Old build error' } };
  assert.deepEqual(await f.call('workspace.preview_errors', input), { status: 'dropped' });
  assert.deepEqual(await f.call('workspace.preview_errors', { ...input, leaseVersion: next.leaseVersion }), { status: 'dropped' });

  const renewal = await view.offer();
  assert.equal(renewal.artifact.key, next.artifact.key);
  const current = { ...input, leaseVersion: next.leaseVersion, artifactKey: next.artifact.key };
  assert.deepEqual(await f.call('workspace.preview_errors', current), { status: 'retry', leaseVersion: renewal.leaseVersion });
  assert.deepEqual(await f.call('workspace.preview_errors', { ...current, leaseVersion: renewal.leaseVersion }), { status: 'accepted' });
});

test('the same startup error can cross two retired leases before the frame is shown', { timeout: 45_000 }, async t => {
  const f = await fixture(t, { portRange: '5650-5659', profileParent: tmpdir(), launch: startScreenshotApi });
  const { id } = await f.call('apps.create', { name: 'Startup report', platform: 'react' });
  const { revision } = await f.call('workspace.read_source', { id });
  await f.call('workspace.write_files', { id, revision, files: { 'web/src/main.jsx': 'throw new Error("Startup failed");' } });
  const windowId = randomUUID();
  const view = await f.open(id, windowId, 'react');
  t.after(() => view.disconnect().catch(() => {}));
  const scope = { id, viewId: view.viewId };
  const input = { ...scope, revision: view.artifact.revision, artifactKey: view.artifact.key,
    report: { kind: 'error', message: 'Startup failed' } };
  let leaseVersion = view.leaseVersion;
  for (let renewal = 0; renewal < 2; renewal++) {
    const next = await view.offer();
    assert.equal(next.artifact.key, input.artifactKey);
    const reply = await f.call('workspace.preview_errors', { ...input, leaseVersion });
    assert.deepEqual(reply, { status: 'retry', leaseVersion: next.leaseVersion });
    leaseVersion = reply.leaseVersion;
  }
  assert.deepEqual(await f.call('workspace.preview_errors', { ...input, leaseVersion }), { status: 'accepted' });
  await view.shown(true, leaseVersion);
  assert.ok((await f.call('workspace.preview_repair_state', { ...scope, windowId, leaseVersion })).offer);
});

test('runtime reports are dropped after the preview event stream disconnects', { timeout: 45_000 }, async t => {
  const f = await fixture(t, { portRange: '5650-5659', profileParent: tmpdir(), launch: startScreenshotApi });
  const { id } = await f.call('apps.create', { name: 'Disconnected report', platform: 'react' });
  const { revision } = await f.call('workspace.read_source', { id });
  await f.call('workspace.write_files', { id, revision, files: { 'web/src/main.jsx': 'document.body.textContent = "Preview";' } });
  const windowId = randomUUID();
  const view = await f.open(id, windowId, 'react');
  await view.shown();
  const scope = { id, viewId: view.viewId, leaseVersion: view.leaseVersion };
  const input = { ...scope, revision: view.artifact.revision, artifactKey: view.artifact.key,
    report: { kind: 'error', message: 'Runtime fixture' } };
  const state = () => f.call('workspace.preview_repair_state', { ...scope, windowId });

  assert.deepEqual(await f.call('workspace.preview_errors', input), { status: 'accepted' });
  assert.ok((await state()).offer);
  await view.disconnect();
  const deadline = AbortSignal.timeout(5000);
  while ((await state()).offer) await delay(25, undefined, { signal: deadline });
  assert.deepEqual(await f.call('workspace.preview_errors', input), { status: 'dropped' });
});
