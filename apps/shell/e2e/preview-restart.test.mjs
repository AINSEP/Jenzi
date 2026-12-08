import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Server as TcpServer } from 'node:net';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mock, test } from 'node:test';
import * as shellCommands from '@jini-ai/platform/shell';
import { chromium } from 'playwright';
import { openExpoWebExport } from './expo-web-export.fixture.mjs';
import { sandboxShell } from './sandbox-shell.mjs';
import { expoDependencies } from '../server/starter.ts';

// Same narrow exporter seam as trash.test.mjs. Real pins, Board routes, static exports and shell lifecycle.
mock.module('@jini-ai/platform/shell', { namedExports: { ...shellCommands, async execFileBuffered(command, args, options) {
  let out, surface;
  if (basename(args[0] ?? '') === 'linked-web-build.mjs') {
    [out, surface] = [args[2], 'Web'];
    await mkdir(join(out, 'web-assets'), { recursive: true });
  } else if (args[0]?.endsWith('/expo/bin/cli') && args[1] === 'export') {
    [out, surface] = [args[args.indexOf('--output-dir') + 1], 'Expo'];
    await mkdir(out, { recursive: true });
  } else return shellCommands.execFileBuffered(command, args, options);
  await writeFile(join(out, 'index.html'), `<h1>${surface} linked export</h1><meta name="board" content="${options.env.EXPO_PUBLIC_BOARD_API}/board">`);
  return { ok: true, stdout: '', stderr: '' };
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

const { startShell } = await import('../server/start.mjs');
const { unseal } = await import('./action-fixture.mjs');
const scratch = fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/preview-restart/', import.meta.url));
const ports = '5690-5699';
const buildChannel = channel('jenzi.preview.build');
const boundedFetch = (url, options) => fetch(url, { signal: AbortSignal.timeout(5000), ...options });

async function fixture(t) {
  assert.equal(process.env.JENZI_PORT_RANGE, ports, 'Use the isolated 5690–5699 preview range');
  assert.ok(!process.env.JENZI_SHELL_DATA_DIR, 'Do not run against a configured shell profile');
  await mkdir(scratch, { recursive: true });
  const data = await mkdtemp(join(scratch, 'profile-'));
  const sandbox = await sandboxShell(data);
  const sdk = join(data, 'expo', 'linked-sdk-' + expoDependencies.expo);
  const bin = join(sdk, 'node_modules', 'expo', 'bin');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'cli'), 'throw new Error("Unexpected real Expo invocation");');
  await writeFile(join(sdk, '.installed'), '');
  const builds = [];
  const capture = event => builds.push(event.appId);
  buildChannel.subscribe(capture);
  let shell;
  const start = async () => { shell = await startShell({ defaultDataDir: data, port: 5690 }); };
  const close = async () => { const current = shell; shell = undefined; await current?.close(); };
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
  async function call(tool, input) {
    const response = await boundedFetch(url + '/api/tools/call', { method: 'POST', headers: {
      origin: url, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin',
    }, body: JSON.stringify({ tool, input }) });
    const body = await response.json();
    assert.equal(response.status, 200, tool + ': ' + (body.error ?? response.status));
    return body;
  }
  async function open(id, windowId) {
    const viewId = randomUUID();
    const query = new URLSearchParams({ app: id, view: viewId, ...(windowId && { window: windowId }) });
    const stream = await boundedFetch(`${url}/api/preview/changes?${query}`, { headers: { origin: url } });
    assert.equal(stream.status, 200);
    const preview = await call('workspace.preview', { id, viewId });
    assert.ok(preview.artifact?.webUrl && preview.artifact?.expoUrl, preview.error);
    const shown = (visible = true) => call('workspace.preview_shown', { id, viewId, leaseVersion: preview.leaseVersion, visible });
    return { artifact: preview.artifact, shown, disconnect: () => stream.body.cancel() };
  }
  async function create(name, limit = 100) {
    const { id } = await call('apps.create', { name, platform: 'linked' });
    if (limit !== 100) await edit(id, limit);
    return id;
  }
  async function edit(id, limit) {
    const path = 'packages/core/logic.ts';
    const { revision, files } = await call('workspace.read_source', { id });
    return call('workspace.write_files', { id, revision, files: {
      [path]: files[path].replace(/maxTitleLength = \d+/, 'maxTitleLength = ' + limit),
    } });
  }
  return { data, url, start, close, closePreviewWindow: id => shell.closePreviewWindow(id),
    async restart() { await close(); await start(); assert.equal(shell.url, url); }, call, create, edit, open, builds };
}

async function exportHtml(url) {
  const response = await boundedFetch(url).catch(error => {
    assert.fail(`Expected the old export URL before any on-demand build, got ${error.cause?.code ?? error.message}`);
  });
  assert.equal(response.status, 200, 'The old export URL must serve its prior artifact');
  return response.text();
}

async function boardRoute({ webUrl, expoUrl }) {
  const [web, expo] = await Promise.all([exportHtml(webUrl), exportHtml(expoUrl)]);
  assert.match(web, /Web linked export/);
  assert.match(expo, /Expo linked export/);
  const pattern = /name="board" content="([^"]+)"/;
  const route = web.match(pattern)?.[1];
  assert.ok(route && route === expo.match(pattern)?.[1], 'Web and Expo use the same Board route');
  return route;
}

async function board(url, title) {
  const response = await boundedFetch(url, title && { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'add', title }) });
  return { status: response.status, body: await response.text() };
}

const pair = ({ webUrl, expoUrl, revision }) => ({ webUrl, expoUrl, revision });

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
  const browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => /^http:\/\/127\.0\.0\.1:569\d\//.test(route.request().url()) ? route.fallback() : route.abort());
    const phone = await openExpoWebExport(page, f.url, b.artifact.expoUrl);
    await phone.getByRole('heading', { name: 'Expo linked export' }).waitFor({ timeout: 10_000 });
  } finally { await browser.close(); }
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
