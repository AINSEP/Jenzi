import { newCase } from './browser.mjs';
import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { channel } from 'node:diagnostics_channel';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { appendFile, mkdir, mkdtemp, readFile, stat, truncate } from 'node:fs/promises';
import { createServer, get } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { bindAppBackend } from '../server/composition/slices/app-backend.ts';
import { createObservability } from '../server/composition/observability.ts';
import { delegatedFailure } from '../server/delegated-diagnostics.ts';
import { createApi } from '../server/api.ts';
import { createPortPlan, listenTcp } from '../server/port-plan.ts';
import { sandboxShell } from './sandbox-shell.mjs';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { expoDependencies } from '../server/starter.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const scratch = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(repoRoot, 'ADS-memory/.local-artifacts/obs-scratch');
const incidentId = /ERR-[A-F0-9]{4}(?:-[A-F0-9]{4}){3}/;
const fault = 'Synthetic failure token=fixture-observability-token /Users/incident-owner/private/file';
const incidents = dataDir => join(dataDir, 'observability', 'incidents.jsonl');

async function fixture(t, options = {}) {
  await mkdir(scratch, { recursive: true });
  const dataDir = await mkdtemp(join(scratch, 'incident-'));
  if (process.env.JENZI_E2E_REPO_LOCAL === '1') {
    const sandbox = await sandboxShell(dataDir);
    t.after(() => sandbox.restore());
  }
  const portPlan = createPortPlan(Number(process.env.JENZI_PORT ?? 5478), process.env.JENZI_PORT_RANGE ?? '5470-5479');
  const origin = 'http://127.0.0.1:' + portPlan.shellPort;
  let api;
  let closing;
  const close = () => closing ??= api.close();
  const start = async () => {
    closing = undefined;
    api = await createApi({
      dataDir, repoRoot, origin, portPlan, agyConfigHome: dataDir,
      folderPicker: { available: true, pick: async () => { throw new Error(fault); } },
      ...options,
    });
  };
  await start();
  const server = createServer((req, res) => api.handle(req, res, () => res.writeHead(404).end()));
  t.after(async () => {
    server.closeAllConnections();
    await Promise.all([new Promise(resolve => server.close(resolve)), close()]);
  });
  await listenTcp(server, portPlan.shellPort, '127.0.0.1');
  const url = origin + '/api/tools/call';
  const client = async (tool, input, accept = 'application/json') => fetch(url, {
    method: 'POST', headers: { ...api.sessionHeaders(), origin, 'content-type': 'application/json', accept, 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ tool, input }),
  });
  async function restart() { await close(); await start(); }
  const get = path => fetch(origin + path, { headers: { ...api.sessionHeaders(), origin, 'sec-fetch-site': 'same-origin' } });
  const post = (path, headers = {}) => fetch(origin + path, {
    method: 'POST', headers: { ...api.sessionHeaders(), origin, 'sec-fetch-site': 'same-origin',
      'content-type': 'application/json', ...headers }, body: '{}',
  });
  return { dataDir, origin, client, restart, close, get, post, startHistoryCompaction: () => api.startHistoryCompaction() };
}

async function profileTraceFixture(t) {
  // Exercise the owner profile's store, independently of the shared CI artifact.
  const previous = process.env.JENZI_TRACE_SQLITE;
  delete process.env.JENZI_TRACE_SQLITE;
  try { return await fixture(t); }
  finally {
    if (previous !== undefined) process.env.JENZI_TRACE_SQLITE = previous;
  }
}

const rawGet = async (url, headers) => {
  const response = await new Promise((resolve, reject) => get(url, { headers }, resolve).on('error', reject));
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  return { status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() };
};
const opened = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };

test('a page opened on another loopback hostname moves to the local shell address', async t => {
  const { origin } = await fixture(t);
  const { port } = new URL(origin);
  for (const host of ['localhost:' + port, '[::1]:' + port]) {
    const response = await rawGet(origin + '/settings?tab=ai', { host, ...opened });
    assert.equal(response.status, 302, host);
    assert.equal(response.headers.location, origin + '/settings?tab=ai');
    assert.equal(response.headers['set-cookie'], undefined);
  }
  // Only a page moves. API calls, parts of a page and foreign hostnames stay refused.
  for (const [path, headers] of [
    ['/api/tools/call', { host: 'localhost:' + port, ...opened }],
    ['/src/app/main.tsx', { host: 'localhost:' + port, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' }],
    ['/settings', { host: 'localhost:' + port, ...opened, 'sec-fetch-dest': 'iframe' }],
    ['/settings', { host: 'foreign.invalid:' + port, ...opened }],
  ]) {
    const response = await rawGet(origin + path, headers);
    assert.equal(response.status, 403, path + ' ' + headers.host);
    assert.equal(response.headers.location, undefined);
  }
});

test('a refused page load explains itself on a page, and a refused API call stays JSON', async t => {
  const { origin } = await fixture(t);
  const crossSite = { ...opened, 'sec-fetch-site': 'cross-site' };
  const page = await rawGet(origin + '/api/settings/personal-cli-tools?from=<b>', crossSite);
  assert.equal(page.status, 403);
  assert.match(page.headers['content-type'], /^text\/html/);
  assert.ok(page.body.includes('Local access denied.'));
  assert.ok(page.body.includes(`href="${origin}/"`), 'Offer a way back into Jenzi');
  assert.doesNotMatch(page.body, /from=|personal-cli-tools/, 'Never echo the request');
  assert.equal(page.headers['set-cookie'], undefined);
  const data = await rawGet(origin + '/api/settings/personal-cli-tools', { ...crossSite, 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' });
  assert.equal(data.status, 403);
  assert.deepEqual(JSON.parse(data.body), { error: 'Local access denied.' });
});

test('a request that arrives after shutdown is told so instead of reading a closed store', async t => {
  const { close, get, client } = await fixture(t);
  assert.equal((await get('/api/ai-providers/settings')).status, 200);
  await close();
  for (const send of [() => get('/api/ai-providers/settings'), () => client('apps.list', {})]) {
    const reply = await send();
    assert.equal(reply.status, 503);
    assert.deepEqual(await reply.json(), { error: 'Jenzi is shutting down.' });
  }
});

test('recent errors retain the renderer route and the tool step', async t => {
  const { origin, client } = await fixture(t);
  const headers = { origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' };
  const relay = '/api/admin/v1/telemetry/renderer-fault';
  const report = route => fetch(origin + relay, {
    method: 'POST', headers, body: JSON.stringify({ type: 'error', route }),
  });
  assert.equal((await report('/admin/observability?query=private')).status, 400);
  const faultReply = await report('/admin/observability');
  assert.equal(faultReply.status, 202);
  const { errorId: rendererId } = await faultReply.json();
  const toolReply = await client('folders.pick', {});
  assert.equal(toolReply.status, 500);
  const { errorId: toolId } = await toolReply.json();
  const response = await fetch(origin + '/api/admin/v1/workspaces/jenzi/system/server-logs', { headers });
  assert.equal(response.status, 200);
  const { entries } = await response.json();
  assert.match(entries.find(row => row.errorId === rendererId)?.message ?? '', /error.*\/admin\/observability/i);
  assert.match(entries.find(row => row.errorId === toolId)?.message ?? '', /Choose a folder/);
  assert.doesNotMatch(JSON.stringify(entries), /query=private|fixture-observability-token/);
});

test('phone start reference records the Metro exit cause without CLI output', async t => {
  const { client, dataDir } = await fixture(t);
  const created = await client('apps.create', { name: 'Phone fixture', platform: 'expo', phoneStarter: true });
  assert.equal(created.status, 200);
  const { id } = await created.json();
  await fakeExpoInstall(join(dataDir, 'expo', 'sdk-' + expoDependencies.expo), {
    cli: 'console.error("Failed: fixture startup detail token=fixture-metro-token /synthetic/source"); process.exit(23);',
  });
  const reply = await client('workspace.phone_preview', { id });
  assert.equal(reply.status, 500);
  const { errorId, error } = await reply.json();
  assert.match(errorId, incidentId);
  assert.doesNotMatch(error, /fixture startup detail|fixture-metro-token/);
  const row = (await incidentRows(dataDir)).find(entry => entry.errorId === errorId);
  assert.match(row?.message ?? '', /Start Expo Metro.*PHONE_METRO_START_FAILED/);
  assert.match(row.message, /Cause: Expo exited with code 23 while starting Metro\./);
  assert.doesNotMatch(row.message, /fixture startup detail/);
  assert.doesNotMatch(row.message, /fixture-metro-token|synthetic\/source|at async/);
});

test('incident survives restart and rotation', async t => {
  const { dataDir, client, restart, origin } = await fixture(t);
  const file = incidents(dataDir);
  const outbound = [];
  const requests = channel('undici:request:create');
  const observe = ({ request }) => { if (request.origin !== origin) outbound.push(request.origin); };
  requests.subscribe(observe);
  t.after(() => requests.unsubscribe(observe));

  assert.ok((await client('folders.pick', {})).status >= 400);
  const first = await readFile(file, 'utf8').catch(error => {
    assert.fail('The reporter did not write a durable incident: ' + error.code);
  });
  assert.match(first, incidentId);
  assert.doesNotMatch(first, /fixture-observability-token|incident-owner|private\/file|at async/);
  assert.equal((await stat(file)).mode & 0o777, 0o600);

  // Leave the first incident at the tail of a near-full file, without making thousands of calls.
  await truncate(file, 5_000_000 - Buffer.byteLength(first));
  await appendFile(file, '\n' + first);
  await restart();
  assert.ok((await client('folders.pick', {})).status >= 400);
  const recent = await readFile(file, 'utf8');
  const rotated = await readFile(file + '.1', 'utf8');
  assert.ok(rotated.endsWith(first), 'The previous incident must survive rotation and API restart.');
  assert.match(recent, incidentId);
  assert.notEqual(recent.match(incidentId)[0], first.match(incidentId)[0]);
  assert.equal((await stat(file + '.1')).mode & 0o777, 0o600);
  assert.deepEqual(outbound, []);
});

test('sink failure does not break the caller', async t => {
  const { dataDir, client } = await fixture(t);
  const file = incidents(dataDir);
  // The incident file's append fails, as on a full or read-only disk.
  const append = fs.appendFileSync;
  let attempts = 0;
  t.mock.method(fs, 'appendFileSync', (path, ...args) => {
    if (path !== file) return append(path, ...args);
    attempts++;
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  });
  // Jini's writer imports appendFileSync by name, which sees the mock only once the ESM bindings are synced.
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const failed = await client('folders.pick', {});
  assert.ok(failed.status >= 400 && failed.status < 600);
  assert.match(JSON.stringify(await failed.json()), /Synthetic failure|could not finish/i);
  const status = await client('folders.probe', {});
  assert.equal(status.status, 200);
  await assert.rejects(stat(file), { code: 'ENOENT' });
  assert.equal(attempts, 1, 'The API did not attempt to write the incident to its faulting sink.');
});

/** An incident line with the app facts Jini's writer saves under `fields` put back beside the rest. */
const incidentRow = line => {
  const { fields, ...row } = JSON.parse(line);
  return { ...row, ...fields };
};

async function incidentRows(dataDir) {
  const text = await readFile(incidents(dataDir), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  return text.trim().split('\n').filter(Boolean).map(incidentRow);
}

test('unexpected tool failure is one safe 500', async t => {
  const { dataDir, client } = await fixture(t);
  const response = await client('folders.pick', {});
  const body = await response.json();
  assert.doesNotMatch(JSON.stringify(body), /fixture-observability-token|incident-owner/,
    'The tool error body disclosed raw provider text.');
  assert.equal(response.status, 500);
  assert.match(body.errorId, incidentId);
  const rows = await incidentRows(dataDir);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].message.includes(body.errorId));
  const shell = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const corePin = shell.dependencies['@jini-ai/core'];
  assert.match(corePin, /^\d+\.\d+\.\d+$/);
  assert.equal(rows[0].jiniVersion, corePin);
});

test('unexpected engine failure is one safe chat incident', async t => {
  const { dataDir, client } = await fixture(t);
  // The real engine host hits ENOENT while resolving its state directory, before spawning a CLI.
  const previous = process.env.HOME;
  process.env.HOME = join(dataDir, 'fixture-private-home');
  try {
    const response = await client('agent.reply', { prompt: 'Test engine failure', selection: { agentId: 'claude' } }, 'text/event-stream');
    assert.equal(response.status, 200);
    const wire = await response.text();
    assert.doesNotMatch(wire, /ENOENT|fixture-private-home/, 'The chat stream disclosed raw engine startup text.');
    const errorLine = wire.match(/event: error\ndata: ([^\n]+)/);
    assert.ok(errorLine, 'Expected an SSE error frame');
    const body = JSON.parse(errorLine[1]);
    assert.match(body.errorId, incidentId);
    assert.ok(body.message.includes(body.errorId));
    const rows = await incidentRows(dataDir);
    assert.equal(rows.length, 1);
    assert.ok(rows[0].message.includes(body.errorId));
  } finally {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
  }
});

test('known refusal has no incident', async t => {
  const { dataDir, client } = await fixture(t);
  // An unregistered engine is a known input refusal (it answers 200 with the message in the body).
  const refused = await client('agent.reply', { prompt: 'Test blocked engine', selection: { agentId: 'not-registered' } });
  assert.match(JSON.stringify(await refused.json()), /Unknown agent engine/);
  assert.deepEqual(await incidentRows(dataDir), [], 'A known refusal was recorded as an unexpected incident.');
  const typed = await client('folders.validate', {});
  assert.equal(typed.status, 400);
  assert.deepEqual(await incidentRows(dataDir), []);
});

const system = (origin, workspace = 'jenzi') => origin + '/api/admin/v1/workspaces/' + workspace + '/system';
const ownerHeaders = { 'sec-fetch-site': 'same-origin' };

test('system logs reject non-owner and wrong workspace', async t => {
  const { origin, client } = await fixture(t);
  const failure = await (await client('folders.pick', {})).json();
  for (const route of ['server-logs', 'observability-status']) {
    const denied = await fetch(system(origin) + '/' + route);
    assert.equal(denied.status, 403, 'An owner-only system route must reject requests without browser provenance.');
    assert.equal((await fetch(system(origin) + '/' + route, {
      headers: { ...ownerHeaders, origin: 'https://foreign.invalid' },
    })).status, 403);
    const wrong = await fetch(system(origin, 'other-workspace') + '/' + route, { headers: ownerHeaders });
    assert.equal(wrong.status, 404);
    const allowed = await fetch(system(origin) + '/' + route, { headers: ownerHeaders });
    assert.equal(allowed.status, 200, 'The local owner could not read ' + route);
    const result = await allowed.json();
    if (route === 'server-logs') {
      assert.ok(result.capturing);
      assert.deepEqual(result.entries.map(row => row.errorId), [failure.errorId]);
    } else {
      assert.equal(result.enabled, true);
      assert.equal(result.serviceName, 'jenzi');
      assert.equal(result.exportEnabled, false);
    }
  }
});

test('personal CLI settings default to inherit and survive a shell restart', async t => {
  const { origin, restart } = await fixture(t);
  const url = origin + '/api/settings/personal-cli-tools';
  const headers = { ...ownerHeaders, origin, 'content-type': 'application/json' };
  assert.deepEqual(await (await fetch(url, { headers })).json(), { enabled: true });
  const saved = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ enabled: false }) });
  assert.equal(saved.status, 200);
  await restart();
  assert.deepEqual(await (await fetch(url, { headers })).json(), { enabled: false });
});

test('owner timing reads report workspace request percentiles', async t => {
  const { origin, client, get } = await profileTraceFixture(t);
  const created = await client('apps.create', { name: 'Workspace timing fixture', platform: 'vue' });
  assert.equal(created.status, 200);
  const { id } = await created.json();
  const source = await client('workspace.read_source', { id });
  assert.equal(source.status, 200);
  await source.json();

  const path = '/api/admin/v1/local-observability/timings?kinds=http.request&nameContains=workspace.read_source';
  assert.equal((await fetch(origin + path)).status, 403);
  assert.equal((await fetch(origin + path, { headers: { ...ownerHeaders, authorization: 'Bearer fixture' } })).status, 403);
  const response = await get(path);
  assert.equal(response.status, 200);
  const { rows } = await response.json();
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.name, 'POST /api/tools/call/workspace.read_source');
  assert.equal(row.count, 1);
  assert.ok(Number.isFinite(row.p50Ms) && row.p50Ms >= 0);
  assert.equal(row.p90Ms, row.p50Ms);
  assert.equal(row.p99Ms, row.p50Ms);
});

test('owner timings separate shell routes and chat reads without recording request values', async t => {
  const { get, client } = await profileTraceFixture(t);
  const timings = '/api/admin/v1/local-observability/timings?kinds=';
  for (let attempt = 0; attempt < 2; attempt++) {
    const settings = await get('/api/settings/personal-cli-tools?key=private-query');
    assert.equal(settings.status, 200);
    await settings.json();
  }
  const chat = await client('chat.list', {});
  assert.equal(chat.status, 200);
  await chat.json();
  const requests = await (await get(timings + 'http.request')).json();
  assert.equal(requests.rows.find(row => row.name === 'GET /api/settings/personal-cli-tools')?.count, 2);
  assert.equal(requests.rows.find(row => row.name === 'POST /api/tools/call/chat.list')?.count, 1);
  const queries = await (await get(timings + 'db.query')).json();
  assert.ok(queries.rows.some(row => row.name.includes('ai_chats')));
  assert.doesNotMatch(JSON.stringify([requests, queries]), /private-query|SELECT .* FROM/i);
});

test('browser observability accepts an authenticated batch', async t => {
  const { origin, get } = await profileTraceFixture(t);
  const body = JSON.stringify([{
    type: 'request', input: { method: 'POST', path: '/api/tools/call' },
    outcome: { statusCode: 200, routePattern: '/api/tools/call' },
  }, {
    type: 'page_paint',
    paint: { page: '/workspace?app=fixture', navigation: 'in_app', firstContentMs: 25,
      largestContentMs: 40, firstByteMs: 10, interactionDelayMs: null, layoutShift: null },
  }]);
  const request = headers => fetch(origin + '/api/admin/v1/telemetry/observability', {
    method: 'POST', headers: { ...ownerHeaders, 'content-type': 'application/json', ...headers }, body,
  });
  assert.equal((await request({ origin: 'https://foreign.invalid' })).status, 403);
  const accepted = await request({ origin });
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), { accepted: 2, receipts: [] });
  const saved = await get('/api/admin/v1/local-observability/page-paints');
  assert.equal(saved.status, 200);
  const { rows } = await saved.json();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].page, '/workspace');
  assert.equal(rows[0].largestContentMs, 40);
});

test('system logs reject invalid filters', async t => {
  const { origin } = await fixture(t);
  for (const query of ['limit=0', 'level=urgent', 'sinceIso=tomorrow']) {
    const response = await fetch(system(origin) + '/server-logs?' + query, { headers: ownerHeaders });
    assert.equal(response.status, 400, 'The installed log filter parser did not reject ' + query);
    assert.match(await response.text(), new RegExp(query.split('=')[0]));
  }
  const empty = await (await fetch(system(origin) + '/server-logs', { headers: ownerHeaders })).json();
  assert.equal(empty.capturing, true);
  assert.deepEqual(empty.entries, []);
});

async function browserFixture(t) {
  const browserScratch = process.env.JENZI_TEST_SCRATCH_ROOT ?? scratch;
  const shots = process.env.JENZI_E2E_SCREENSHOTS ?? join(browserScratch, 'shots');
  await mkdir(browserScratch, { recursive: true });
  const { startShell } = await import('../server/start.mjs');
  const dataDir = await mkdtemp(join(browserScratch, 'browser-'));
  const portPlan = createPortPlan(Number(process.env.JENZI_PORT ?? 5478), process.env.JENZI_PORT_RANGE ?? '5470-5479');
  const profile = join(dataDir, 'profile');
  if (process.env.JENZI_E2E_REPO_LOCAL === '1') {
    const sandbox = await sandboxShell(dataDir);
    t.after(() => sandbox.restore());
  }
  const shell = await startShell({ defaultDataDir: profile, portPlan, agyConfigHome: dataDir,
    folderPicker: { available: true, pick: async () => { throw new Error(fault); } } });
  t.after(() => shell.close());
  await mkdir(shots, { recursive: true });
  const context = await newCase({ viewport: { width: 1440, height: 950 },
    permissions: ['clipboard-read', 'clipboard-write'] });
  t.after(() => context.close());
  if (process.env.JENZI_E2E_REPO_LOCAL === '1') {
    await context.route('**/*', route => new URL(route.request().url()).origin === shell.url ? route.fallback() : route.abort());
  }
  await bindShellSession(context, shell);
  const page = await context.newPage();
  const shot = name => page.screenshot({ path: join(shots, name + '.png'), fullPage: true });
  const pick = () => fetch(shell.url + '/api/tools/call', { method: 'POST',
    headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json', ...ownerHeaders },
    body: JSON.stringify({ tool: 'folders.pick', input: {} }) }).then(response => response.json());
  return { page, origin: shell.url, shot, pick, dataDir: profile };
}

test('owner opens the local-only overview', { timeout: 60_000 }, async t => {
  const { page, origin, shot } = await browserFixture(t);
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  const nav = page.getByRole('link', { name: 'Observability', exact: true });
  await nav.waitFor({ timeout: 8_000 }).catch(() => assert.fail('The owner has no Observability navigation entry.'));
  await nav.click();
  await page.getByRole('heading', { name: 'Observability', exact: true }).waitFor();
  const overview = page.getByRole('region', { name: 'Observability Overview' });
  await overview.getByText(/stored locally|logged locally/i).waitFor();
  await overview.getByText(/export is off|nothing is sent anywhere/i).first().waitFor();
  assert.equal(await page.getByText('Queries', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Send test error' }).count(), 0);
  const strip = page.locator('.observability-section .jini-tabbed-dialog-sidebar');
  const tabs = strip.locator('.jini-tabbed-dialog-nav-item');
  const tabTops = await tabs.evaluateAll(items => items.map(tab => Math.round(tab.getBoundingClientRect().top)));
  assert.equal(tabTops.length, 8);
  await page.getByText('Server requests', { exact: true }).waitFor();
  const tabStyle = await tabs.first().evaluate(tab => {
    const { borderBottomColor, borderBottomWidth } = getComputedStyle(tab);
    return parseFloat(borderBottomWidth) >= 2 && borderBottomColor !== 'rgba(0, 0, 0, 0)';
  });
  const stripBox = await strip.boundingBox();
  const overviewBox = await overview.boundingBox();
  const docs = overview.getByRole('link', { name: /OpenTelemetry documentation/i });
  assert.deepEqual({
    horizontalTabStripAbovePanel: new Set(tabTops).size === 1 && stripBox.y + stripBox.height <= overviewBox.y,
    activeTabUnderline: tabStyle,
    overviewRefresh: await overview.getByRole('button', { name: 'Refresh', exact: true }).count(),
    docsUnderline: await docs.evaluate(link => getComputedStyle(link).textDecorationLine),
    styledDocsLink: await docs.evaluate(link => {
      const { color } = getComputedStyle(link);
      return !['rgb(0, 0, 238)', 'rgb(0, 0, 0)', getComputedStyle(link.parentElement).color].includes(color);
    }),
    alignedCappedLede: await overview.locator('.jini-observability-lede').evaluateAll(
      (paragraphs, left) => paragraphs.length === 2 && paragraphs.every(p => {
        const box = p.getBoundingClientRect();
        return Math.abs(box.left - left) <= 1 && box.width <= 720;
      }), stripBox.x),
  }, {
    horizontalTabStripAbovePanel: true, activeTabUnderline: true, overviewRefresh: 0,
    docsUnderline: 'none', styledDocsLink: true, alignedCappedLede: true,
  }, 'Tovu’s wide screen uses one underlined horizontal tab strip above the panel, capped prose and a plain docs link without Overview Refresh.');
  await shot('jenzi-observability-overview-wide');
  await page.getByRole('region', { name: 'Observability Providers' }).getByText('No provider connected yet', { exact: true }).waitFor();
  await page.getByText('AI', { exact: true }).click();
  await page.getByRole('region', { name: 'Tool gaps' }).getByText('No tool gaps recorded.', { exact: true }).waitFor();
  await shot('jenzi-observability-tool-gaps-wide');
});

test('Errors and crashes groups delegated failures by app, tool and safe cause, preserving the latest reference', { timeout: 60_000 }, async t => {
  const { page, origin, dataDir } = await browserFixture(t);
  const sink = await createObservability(dataDir);
  t.after(() => sink.sqlite?.dispose());
  const first = randomUUID(), other = randomUUID();
  const write = 'workspace.write_files';
  const cases = [
    [first, write, './ledger'], [first, write, './ledger'],
    [first, write, './prices'], [other, write, './ledger'], [first, 'design.preview.capture', 'phone'],
  ];
  const ids = cases.map(([appId, tool, missing]) => {
    const error = new Error('Web build failed. Could not resolve "' + missing + '" from "core/items.ts"\n' + fault);
    const refused = sink.ingress(() => sink.withApp({ appId, revision: 'current' }, () =>
      delegatedFailure(tool, error, sink.reporter)));
    const ref = refused.message.match(incidentId)?.[0];
    assert.ok(ref);
    return ref;
  });
  assert.equal(new Set(ids).size, cases.length);
  const raw = await readFile(incidents(dataDir), 'utf8');
  assert.doesNotMatch(raw, /fixture-observability-token|incident-owner|private\/file|Synthetic failure/);
  const rows = raw.trim().split('\n').map(incidentRow);
  for (const [index, [appId, tool, cause]] of cases.entries()) {
    const row = rows.find(item => item.errorId === ids[index]);
    assert.equal(row?.appId, appId);
    assert.ok(row.message.includes(tool));
    if (tool === write) assert.ok(row.message.includes(cause) && row.message.includes('core/items.ts'));
    else assert.match(row.message, /could not capture|check.*preview/i);
  }
  const owned = sink.source(first).read().entries;
  assert.ok(owned.some(row => row.errorId === ids[0]));
  assert.ok(!owned.some(row => row.errorId === ids[3]));
  await page.goto(origin + '/observability');
  await page.getByText('Errors and crashes', { exact: true }).click();
  const groups = page.locator('.jini-observability-error');
  await groups.first().waitFor();
  // Name every group on failure: an extra one is a fault the page recorded.
  assert.equal(await groups.count(), 4, (await groups.allInnerTexts()).join('\n---\n'));
  const repeated = groups.filter({ hasText: '×2' });
  assert.equal(await repeated.count(), 1);
  await repeated.locator('button[aria-expanded=false]').click();
  const detail = await repeated.locator('.jini-observability-error-message').innerText();
  for (const field of [first, write, './ledger', 'core/items.ts', ids[1]]) assert.ok(detail.includes(field), field);
  assert.doesNotMatch(detail, /fixture-observability-token|incident-owner|private\/file|Synthetic failure/);
});

test('recent errors loads on selection, groups, expands, copies and refreshes', { timeout: 60_000 }, async t => {
  const { page, origin, shot, pick } = await browserFixture(t);
  const recent = await pick();
  await pick();
  let reads = 0;
  page.on('request', request => { if (request.url().includes('/system/server-logs')) reads++; });
  await page.goto(origin + '/observability');
  const tab = page.getByText('Errors and crashes', { exact: true });
  await tab.waitFor({ timeout: 8_000 }).catch(() => assert.fail('The installed Observability screen has no Errors and crashes tab.'));
  assert.equal(reads, 0);
  await tab.click();
  const rows = page.locator('.jini-observability-error');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 1, (await rows.allInnerTexts()).join('\n---\n'));
  assert.match(await rows.first().innerText(), /×2/);
  await rows.first().locator('button[aria-expanded=false]').click();
  assert.equal(await rows.first().locator('button[aria-expanded=true]').count(), 1);
  await rows.first().getByRole('button', { name: 'Copy', exact: true }).click();
  await rows.first().getByRole('button', { name: 'Copied', exact: true }).waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), incidentId);
  const prior = reads;
  const refresh = page.getByRole('region', { name: 'Recent server errors' }).getByRole('button', { name: 'Refresh', exact: true });
  const refreshed = page.waitForResponse(response => response.url().includes('/system/server-logs'));
  await refresh.click();
  await refreshed;
  assert.ok(reads > prior);
  assert.match(recent.errorId, incidentId);
  await shot('jenzi-observability-recent-errors-wide');
});

async function crashComponent(page, origin, path, name, flag) {
  const signature = new RegExp(`function ${name}\\([^)]*\\)\\s*\\{`);
  const probe = { response: 'no module request' };
  await page.route(url => url.origin === origin && url.pathname === path, async route => {
    // Keep Vite's transformed imports, module identity and dependency optimizer intact.
    const response = await route.fetch();
    const original = await response.text();
    if (!response.ok() || !signature.test(original)) {
      probe.response = `module status ${response.status()}, render signature ${signature.test(original) ? 'found' : 'missing'}`;
      await route.fulfill({ response });
      return;
    }
    const guard = `if (window.${flag}) { window.__obsCrashReached = true; throw new Error(${JSON.stringify(fault)}); }`;
    probe.response = 'injected guard';
    await route.fulfill({ contentType: 'application/javascript', body: original.replace(signature, match => match + guard) });
  });
  await page.addInitScript(flag => { window[flag] = true; }, flag);
  return probe;
}

async function renderWithFault(t, root = false) {
  const fixture = await browserFixture(t);
  const { page, origin } = fixture;
  const errors = [];
  page.on('pageerror', error => { if (errors.length < 4) errors.push(error.message); });
  const probe = root
    ? await crashComponent(page, origin, '/src/app/Shell.tsx', 'Shell', '__obsRootCrash')
    : await crashComponent(page, origin, '/src/composition/slices/settings-page.tsx', 'SettingsPage', '__obsPageCrash');
  return { ...fixture, errors, async open() {
    await page.goto(origin + (root ? '/' : '/settings'), { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__obsCrashReached === true, undefined, { timeout: 45_000 })
      .catch(() => assert.fail(`Fixture did not execute the injected render guard (${probe.response}). ${errors.join(' | ')}`));
  } };
}

async function retryButtonStyle(button) {
  return button.evaluate(element => {
    const style = getComputedStyle(element);
    return { padding: parseFloat(style.paddingBlockStart), radius: parseFloat(style.borderStartStartRadius) };
  });
}

function assertStyledRetry(scope, { padding, radius }) {
  assert.ok(padding >= 6 && radius >= 4,
    `${scope} Try again is a browser-default button (padding ${padding}px, radius ${radius}px).`);
}

test('page crash leaves nav and chat usable and Retry works', { timeout: 90_000 }, async t => {
  const { page, shot, open } = await renderWithFault(t);
  await open();
  const fallback = page.getByTestId('kit-error-boundary');
  await fallback.waitFor({ timeout: 9_000 }).catch(() => assert.fail('A page render failure left no recoverable page fallback.'));
  const apps = page.getByRole('link', { name: 'Apps', exact: true });
  await apps.waitFor();
  const assistant = page.getByRole('complementary', { name: 'Assistant' });
  if (!await assistant.isVisible()) await page.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await assistant.locator('textarea.jini-composer-input').fill('Still mounted');
  assert.doesNotMatch(await fallback.innerText(), incidentId);
  await shot('jenzi-page-recovery');
  const retry = fallback.getByRole('button', { name: 'Try again', exact: true });
  const style = await retryButtonStyle(retry);
  await page.evaluate(() => { window.__obsPageCrash = false; });
  await retry.click();
  await page.getByRole('heading', { name: 'Jenzi settings', exact: true }).waitFor();
  assert.equal(await assistant.locator('textarea.jini-composer-input').inputValue(), 'Still mounted');
  await apps.click();
  await page.waitForURL('**/apps');
  assertStyledRetry('Page', style);
});

test('a stale Skills chunk offers Reload and never reloads the tab by itself', { timeout: 90_000 }, async t => {
  const { page, origin } = await browserFixture(t);
  let failedLoads = 0;
  await page.route(url => url.origin === origin && url.pathname === '/src/composition/slices/skills.tsx', route => {
    failedLoads++;
    return route.abort();
  });
  await page.goto(origin + '/skills', { waitUntil: 'commit' });
  const reload = page.getByTestId('kit-error-boundary').getByRole('button', { name: 'Reload', exact: true });
  await reload.waitFor();
  assert.equal(await page.evaluate(() => performance.getEntriesByType('navigation')[0]?.type), 'navigate', 'The tab reloaded without being asked, which discards unsaved work');
  assert.equal(failedLoads, 1);
  await reload.click();
  await page.waitForFunction(() => performance.getEntriesByType('navigation')[0]?.type === 'reload');
  await reload.waitFor();
  assert.equal(failedLoads, 2);
});

test('root crash has a provider-independent fallback', { timeout: 90_000 }, async t => {
  const { page, shot, open } = await renderWithFault(t, true);
  await open();
  const fallback = page.getByTestId('kit-error-boundary');
  await fallback.waitFor({ timeout: 9_000 }).catch(() => assert.fail('The renderer root crash left a blank window.'));
  assert.match(await fallback.innerText(), /Jenzi|reload/i);
  assert.doesNotMatch(await fallback.innerText(), incidentId);
  assert.equal(await page.locator('html[data-app-mounted="1"]').count(), 0);
  await shot('jenzi-root-recovery');
  const retry = fallback.getByRole('button', { name: 'Try again', exact: true });
  const style = await retryButtonStyle(retry);
  await page.evaluate(() => { window.__obsRootCrash = false; });
  await retry.click();
  await page.locator('html[data-app-mounted="1"]').waitFor({ state: 'attached' });
  assertStyledRetry('Root', style);
});

test('renderer fault is captured once', { timeout: 90_000 }, async t => {
  const { page, dataDir, open } = await renderWithFault(t);
  const posted = [];
  const payloads = [];
  const receipts = [];
  page.on('response', response => {
    if (!response.url().endsWith('/api/admin/v1/telemetry/renderer-fault')) return;
    const payload = response.request().postDataJSON();
    if (payload?.type !== 'error') return;
    payloads.push(payload);
    posted.push(response.status());
    receipts.push(response);
  });
  await open();
  if (!posted.length) await page.waitForResponse(response => response.url().endsWith('/api/admin/v1/telemetry/renderer-fault')
    && response.request().postDataJSON()?.type === 'error', { timeout: 8_000 }).catch(() => undefined);
  assert.deepEqual(posted, [202], 'The reached renderer fault did not post exactly one error to the local relay.');
  const firstRows = await incidentRows(dataDir);
  assert.equal(firstRows.length, 1);
  assert.deepEqual(await receipts[0].json(), { ingressId: firstRows[0].traceId, errorId: firstRows[0].errorId });
  let additionalResponses = 0;
  const bothRelayResponses = page.waitForResponse(response =>
    response.url().endsWith('/api/admin/v1/telemetry/renderer-fault')
      && response.request().postDataJSON()?.type === 'error' && ++additionalResponses === 2, { timeout: 8_000 });
  await Promise.all([bothRelayResponses, page.evaluate(() => {
    void Promise.reject(new Error('Synthetic rejection token=fixture-observability-token'));
    setTimeout(() => { throw new Error('Synthetic timer failure token=fixture-observability-token'); });
  })]);
  await page.waitForFunction(async () => {
    const response = await fetch('/api/admin/v1/workspaces/jenzi/system/server-logs');
    if (!response.ok) return false;
    return (await response.json()).entries.length >= 3;
  }, undefined, { timeout: 8_000 });
  assert.deepEqual(posted, [202, 202, 202], 'Expected one relay admission each for the caught fault, rejection and timer error.');
  assert.ok(payloads.every(payload => payload.route === '/admin/settings'));
  assert.doesNotMatch(JSON.stringify(payloads), /fixture-observability-token|incident-owner/);
  const rows = await incidentRows(dataDir);
  assert.equal(rows.length, 3);
  assert.doesNotMatch(JSON.stringify(rows), /fixture-observability-token|incident-owner/);
});

test('browser relay rejects foreign origin', async t => {
  const { origin, dataDir } = await fixture(t);
  const path = origin + '/api/admin/v1/telemetry';
  const body = JSON.stringify({ type: 'error', route: '/admin/settings', message: fault, stack: '' });
  const response = await fetch(path, { method: 'POST',
    headers: { origin: 'https://foreign.invalid', 'content-type': 'application/json', ...ownerHeaders }, body });
  assert.equal(response.status, 403, 'The relay must reject foreign origin before reading browser error data.');
  assert.deepEqual(await incidentRows(dataDir), []);
  const allowed = await fetch(path, { method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...ownerHeaders }, body });
  assert.equal(allowed.status, 204);
  assert.equal(await allowed.text(), '');
  const rows = await incidentRows(dataDir);
  assert.equal(rows.length, 1);
  assert.doesNotMatch(JSON.stringify(rows), /fixture-observability-token|incident-owner/);
  const pageview = await fetch(path, { method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...ownerHeaders },
    body: JSON.stringify({ type: 'pageview', route: '/admin/settings' }) });
  assert.equal(pageview.status, 204);
  assert.deepEqual(await incidentRows(dataDir), rows);
});

test('Overview preserves the server reference and retries in place across both route envelopes', { timeout: 75_000 }, async t => {
  const { page, origin } = await browserFixture(t);
  const reference = 'ERR-ABCD-1234-5678-DEF0';
  let response;
  await page.route('**/system/observability-status*', route => response ? route.fulfill({ status: 500, json: response }) : route.continue());
  for (const body of [
    { error: 'Local telemetry is unavailable.', code: 'INTERNAL_ERROR', errorId: reference },
    { error: { message: 'Local telemetry is unavailable. (error ' + reference + ')', code: 'INTERNAL_ERROR', requestId: reference } },
  ]) {
    response = body;
    await page.goto(origin + '/observability', { waitUntil: 'domcontentloaded' });
    const text = page.getByText(/Local telemetry is unavailable/).first();
    await text.waitFor();
    assert.equal((await text.innerText()).split(reference).length, 2);
    const retry = page.getByRole('region', { name: 'Observability Overview' }).getByRole('button', { name: 'Try again', exact: true });
    await retry.waitFor();
    const recovered = page.waitForResponse(reply => reply.url().includes('/system/observability-status') && reply.ok());
    response = undefined;
    await retry.click();
    await recovered;
    await text.waitFor({ state: 'hidden' });
    assert.equal(await retry.count(), 0);
    assert.equal(page.url(), origin + '/observability');
  }
});

test('App Admin reuses each recorded route failure without exposing diagnostics or recording twice', async t => {
  await mkdir(scratch, { recursive: true });
  const dataDir = await mkdtemp(join(scratch, 'app-admin-'));
  const portPlan = createPortPlan(Number(process.env.JENZI_PORT ?? 5478), process.env.JENZI_PORT_RANGE ?? '5470-5479');
  const origin = 'http://127.0.0.1:' + portPlan.shellPort;
  const { ingress, reporter } = await createObservability(dataDir);
  const ids = [];
  // Spreading drops Jini's non-enumerable receipt but keeps the trusted wire requestId.
  const backend = bindAppBackend(dataDir, origin, { ...reporter, describe: (...args) => ({ ...reporter.describe(...args) }) }, portPlan);
  const server = createServer((request, response) => ingress(() => backend.handle(request, response, async () => {
    const error = new Error(fault);
    ids.push(reporter.record({ error, step: 'Read selected app', operation: 'jenzi.app-backend' }).errorId);
    throw error;
  })));
  t.after(async () => {
    server.closeAllConnections();
    await Promise.all([new Promise(resolve => server.close(resolve)), backend.close()]);
  });
  await listenTcp(server, portPlan.shellPort, '127.0.0.1');
  for (let index = 0; index < 2; index++) {
    const response = await fetch(origin + '/api/app-backend/12345678-abcd-1234-abcd-123456789012/admin/status',
      { headers: { origin, ...ownerHeaders } });
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.match(body.errorId, incidentId);
    assert.equal(body.errorId, ids[index]);
    assert.equal(body.error.split(body.errorId).length, 2);
    assert.doesNotMatch(JSON.stringify(body), /fixture-observability-token|incident-owner/);
  }
  assert.notEqual(ids[0], ids[1]);
  assert.deepEqual((await incidentRows(dataDir)).map(row => row.errorId), ids);
});

test('the local trace records Jenzi launches and clean stops', async t => {
  const { dataDir, get, close } = await profileTraceFixture(t);
  const readLaunches = async () => {
    const response = await get('/api/admin/v1/local-observability/timings/launches');
    assert.equal(response.status, 200);
    return (await response.json()).launches;
  };
  const [current] = await readLaunches();
  assert.ok(current?.appVersion, 'Jenzi must record the current launch with its app version');
  assert.match(current.commit, /^[0-9a-f]{7,40}$/i);
  await close();
  const db = new DatabaseSync(join(dataDir, 'traces', 'jenzi.sqlite'), { readOnly: true });
  try { assert.ok(db.prepare('SELECT stopped_at FROM launches').get()?.stopped_at); }
  finally { db.close(); }
});

test('the host samples process usage and the next launch reports a hard kill', { timeout: 75_000 }, async t => {
  await mkdir(scratch, { recursive: true });
  const dataDir = await mkdtemp(join(scratch, 'killed-host-'));
  const module = new URL('../server/composition/observability.ts', import.meta.url).href;
  const env = { ...process.env };
  delete env.JENZI_TRACE_SQLITE;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { setTimeout as wait } from 'node:timers/promises';
    import { createObservability } from ${JSON.stringify(module)};
    const trace = await createObservability(process.argv[1]);
    while (true) {
      const { rows } = await trace.traceReader.readResourceSamples();
      if (rows.length) {
        const { launches } = await trace.traceReader.readLaunches();
        process.send({ sample: rows[0], launchId: launches[0].launchId });
        break;
      }
      await wait(1000);
    }
    process.on('message', () => {});
  `, dataDir], { env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
  });
  const [{ sample, launchId }] = await once(child, 'message', { signal: AbortSignal.timeout(55_000) });
  assert.equal(sample.pid, child.pid);
  assert.equal(sample.role, 'main');
  assert.ok(sample.rss > 0);
  assert.ok(typeof sample.cpuCores === 'number' && sample.cpuCores >= 0);
  assert.ok(child.kill('SIGKILL'));
  assert.deepEqual(await exited, [null, 'SIGKILL']);

  const taggedTrace = process.env.JENZI_TRACE_SQLITE;
  delete process.env.JENZI_TRACE_SQLITE;
  const trace = await createObservability(dataDir).finally(() => {
    if (taggedTrace !== undefined) process.env.JENZI_TRACE_SQLITE = taggedTrace;
  });
  t.after(() => trace.close());
  const { rows } = await trace.traceReader.readCrashes();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].role, 'main');
  assert.equal(rows[0].reason, 'ended_unexpectedly');
  assert.equal(rows[0].launchId, launchId);
});

test('App Admin database work is available through the shared timing reader', async t => {
  const { client, get } = await profileTraceFixture(t);
  const app = await client('apps.create', { name: 'Observed app', platform: 'react' });
  assert.equal(app.status, 200);
  const { id } = await app.json();
  assert.equal((await client('workspace.backend_enable', { id })).status, 200);
  assert.equal((await get('/api/app-backend/' + id + '/admin/status')).status, 200);
  const reply = await get('/api/admin/v1/local-observability/timings?kinds=db.query');
  assert.equal(reply.status, 200);
  assert.ok((await reply.json()).rows.length > 0, 'App Admin statements should be recorded as database work');
});

test('history compaction is available through the shared jobs reader', async t => {
  const { get, startHistoryCompaction } = await profileTraceFixture(t);
  await startHistoryCompaction();
  const reply = await get('/api/admin/v1/local-observability/jobs');
  assert.equal(reply.status, 200);
  const { rows } = await reply.json();
  assert.deepEqual(rows.map(({ name, state }) => ({ name, state })), [
    { name: 'Chat history compaction', state: 'succeeded' },
  ]);
});

test('clearing the trace requires local owner admission and explicit confirmation', async t => {
  const { post } = await profileTraceFixture(t);
  const path = '/api/admin/v1/local-observability/clear';
  const confirmed = { 'x-jenzi-confirm-clear': 'true' };
  assert.equal((await post(path, { ...confirmed, 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await post(path)).status, 403);
  const response = await post(path, confirmed);
  assert.equal(response.status, 200);
  assert.equal(typeof (await response.json()).removed, 'number');
});

test('Jenzi records AI tool counts, token totals and available cost locally', async t => {
  await mkdir(scratch, { recursive: true });
  const dataDir = await mkdtemp(join(scratch, 'ai-cost-'));
  const previous = process.env.JENZI_TRACE_SQLITE;
  delete process.env.JENZI_TRACE_SQLITE;
  const trace = await createObservability(dataDir).finally(() => {
    if (previous !== undefined) process.env.JENZI_TRACE_SQLITE = previous;
  });
  t.after(() => trace.close());
  const sink = trace.sqlite.ai.sink;
  const at = Date.now();
  const traceId = randomUUID();
  sink.record({ kind: 'run_started', traceId, runId: traceId, at, agentId: 'fixture', provider: 'fixture', model: 'fixture', sessionId: null, input: null, tags: [] });
  sink.record({ kind: 'run_finished', traceId, at: at + 1, outcome: 'succeeded', error: null,
    totals: { turns: 1, toolCalls: 2, toolErrors: 0, inputTokens: 12, outputTokens: 5, costUsd: 0.0123 } });
  await sink.flush();
  const { rows: [total] } = await trace.traceReader.readAiTotals();
  assert.equal(total.usage.inputTokens, 12);
  assert.equal(total.costUsd, 0.0123);
  const { rows: [run] } = await trace.traceReader.readAiRuns();
  assert.equal(run.toolCalls, 2);
});
