import dns from 'node:dns/promises';
import { request as http } from 'playwright';
import assert from 'node:assert/strict';
import { unsealDirs } from './sealed-guidance.mjs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApi } from '../server/api.ts';
import { createPortPlan, listenTcp } from '../server/port-plan.ts';
import { expoDependencies } from '../server/starter.ts';
import { fakeExpoInstall } from './fake-expo-install.mjs';
import { shellTools } from './shell-tools.mjs';

async function fixture(t, providerFetch) {
  const dataDir = await mkdtemp(join(tmpdir(), 'fault-recovery-'));
  const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
  const port = Number(process.env.JENZI_PORT ?? 5480);
  const portPlan = createPortPlan(port, port + '-' + (port + 2));
  const origin = 'http://127.0.0.1:' + port;
  const override = process.env.JENZI_TRACE_SQLITE;
  delete process.env.JENZI_TRACE_SQLITE;
  t.after(() => { if (override !== undefined) process.env.JENZI_TRACE_SQLITE = override; });
  const api = await createApi({ providerFetch, dataDir, repoRoot, origin, portPlan, agyConfigHome: dataDir });
  const server = createServer((req, res) => api.handle(req, res, () => res.writeHead(404).end()));
  t.after(async () => {
    server.closeAllConnections();
    await server[Symbol.asyncDispose]();
    await api.close();
    await unsealDirs({ root: dataDir });
    await rm(dataDir, { recursive: true, force: true });
  });
  await listenTcp(server, port, '127.0.0.1');
  const tools = shellTools({ url: origin, sessionHeaders: () => api.sessionHeaders() });
  const { id } = await tools.call('apps.create', { name: 'Pocket notes', platform: 'expo', phoneStarter: true });
  const client = await http.newContext({ baseURL: origin + '/api/ai-providers/',
    extraHTTPHeaders: { ...api.sessionHeaders(), origin, 'sec-fetch-site': 'same-origin' } });
  t.after(() => client.dispose());
  return { ...tools, id, dataDir, port, client };
}

async function checkIncident(dataDir, response, cause) {
  const body = await response.json();
  const text = await readFile(join(dataDir, 'observability', 'incidents.jsonl'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  const rows = text.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  assert.doesNotMatch(text + JSON.stringify(body), /private-fixture|fault-recovery-/);
  assert.equal(rows.length, 1, JSON.stringify(body));
  const [row] = rows;
  if (body.ok === false) assert.ok(body.message.includes(row.errorId));
  else assert.equal(row.errorId, body.errorId);
  assert.match(row.message, cause);
  assert.match(body.error ?? body.message, /try|check|free|again/i);
  assert.match(row.traceId ?? '', /^[a-f0-9]{32}$/);
  const db = new DatabaseSync(join(dataDir, 'traces', 'jenzi.sqlite'), { readOnly: true });
  try {
    const span = db.prepare('SELECT 1 FROM spans WHERE trace_id=? AND span_id=?');
    const until = Date.now() + 5000;
    while (!span.get(row.traceId, row.spanId) && Date.now() < until) await delay(50);
    assert.ok(span.get(row.traceId, row.spanId));
  } finally { db.close(); }
}

const healthy = 'void import(' + JSON.stringify(new URL('./fixtures/phone-metro.mjs', import.meta.url).href) + ');';
const cases = [
  ['child crash', 'process.exit(23)', /exited with code 23/],
  ['child hang', 'setInterval(() => {}, 1000)', /in time/],
  ['preview server failure', `require('node:http').createServer((req,res) => {
    if (req.url === '/status') return res.end('packager-status:running');
    res.writeHead(503).end('private-fixture');
  }).listen(Number(process.argv[process.argv.indexOf('--port') + 1]), '127.0.0.1');`, /HTTP 503/],
  ['occupied ports', healthy, /no free port|ports.*in use/i],
];
for (const [name, cli, cause] of cases) {
  test('phone preview retries after ' + name, { timeout: 110_000 }, async t => {
    const { request, id, dataDir, port } = await fixture(t);
    const directory = join(dataDir, 'expo', 'sdk-' + expoDependencies.expo);
    await fakeExpoInstall(directory, { cli });
    const listeners = [];
    if (name === 'occupied ports') {
      for (const offset of [1, 2]) {
        const listener = createServer();
        await listenTcp(listener, port + offset, '127.0.0.1');
        listeners.push(listener);
        t.after(() => listener.close());
      }
    }
    const failed = await request('workspace.phone_preview', { id });
    for (const listener of listeners) await listener[Symbol.asyncDispose]();
    await fakeExpoInstall(directory, { cli: healthy });
    const retry = await request('workspace.phone_preview', { id });
    assert.equal(retry.status, 200);
    const reader = retry.body.getReader();
    const frame = new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    assert.match(frame, /exp:\/\//);
    await checkIncident(dataDir, failed, cause);
  });
}

for (const unreadable of [false, true]) {
  test('build history recovers after ' + (unreadable ? 'permission loss' : 'file damage'), async t => {
    const { request, call, id, dataDir } = await fixture(t);
    const file = join(dataDir, 'expo', 'eas-builds.json');
    await mkdir(join(dataDir, 'expo'), { recursive: true });
    await writeFile(file, unreadable ? '{}' : '{"private-fixture":');
    if (unreadable) await chmod(file, 0);
    const tool = unreadable ? 'expo.dev_build_status' : 'expo.dev_build_usage';
    const failed = await request(tool, { id });
    await chmod(file, 0o600);
    await writeFile(file, '{}');
    const retry = await call(tool, { id });
    assert.equal(unreadable ? retry.started : retry.used, unreadable ? false : 0);
    await checkIncident(dataDir, failed, unreadable ? /permission/i : /damaged|invalid/i);
  });
}

test('status retries after a missing program is installed', async t => {
  const { request, call, id, dataDir } = await fixture(t);
  await call('secrets.save', { appId: id, name: 'EXPO_TOKEN', value: 'private-fixture' });
  await mkdir(join(dataDir, 'expo'), { recursive: true });
  const last = { buildId: 'sample', url: 'https://expo.dev/builds/sample', startedAt: new Date().toISOString() };
  await writeFile(join(dataDir, 'expo', 'eas-builds.json'), JSON.stringify({ [id]: { last } }));
  const path = process.env.PATH;
  process.env.PATH = dataDir;
  try {
    const failed = await request('expo.dev_build_status', { id });
    await writeFile(join(dataDir, 'eas'), '#!/bin/sh\necho \'{"id":"sample","status":"FINISHED"}\'\n', { mode: 0o700 });
    assert.equal((await call('expo.dev_build_status', { id })).status, 'FINISHED');
    await checkIncident(dataDir, failed, /not installed|missing/i);
  } finally { process.env.PATH = path; }
});

const preset = { protocol: 'openai', providerId: 'openai', baseUrl: 'https://api.openai.com/v1' };
test('locked execution settings save can be retried', async t => {
  const { client, dataDir } = await fixture(t);
  const previous = await (await client.get('settings')).json();
  const next = { ...previous, mode: 'byok', byok: { ...preset, model: 'fixture-model', apiKey: '' } };
  const save = () => client.post('settings', { data: { previous, next } });
  const db = new DatabaseSync(join(dataDir, 'execution-settings.sqlite'));
  db.exec('BEGIN IMMEDIATE');
  let failed;
  try { failed = await save(); } finally { db.close(); }
  assert.equal((await save()).status(), 200);
  assert.equal((await (await client.get('settings')).json()).byok.model, 'fixture-model');
  assert.equal(failed.status(), 500);
  await checkIncident(dataDir, failed, /busy|locked/i);
});

for (const endpoint of ['models', 'test-connection']) test(endpoint + ' recovers after a provider outage', async t => {
  const lookup = dns.lookup.bind(dns);
  t.mock.method(dns, 'lookup', (host, options) => host === new URL(preset.baseUrl).hostname
    ? Promise.resolve([{ address: '93.184.216.34', family: 4 }]) : lookup(host, options));
  let available = false;
  const { client, dataDir } = await fixture(t, async () => available
    ? Response.json({ data: [{ id: 'fixture-model' }], choices: [{ message: { content: 'OK' } }] }) : new Response('private-fixture', { status: 503 }));
  const saved = await client.put('credential', { data: { ...preset, apiKey: 'private-fixture' } });
  assert.equal(saved.status(), 200, await saved.text());
  const data = { ...preset, model: 'fixture-model', useAdminStoredCredential: true };
  const discover = () => client.post(endpoint, { data });
  const failed = await discover();
  available = true;
  const retry = await discover();
  assert.equal((await retry.json()).ok, true);
  await checkIncident(dataDir, failed, /503|unavailable/i);
});

test('personal settings stay unchanged on write denial and save on retry', async t => {
  const { client, dataDir } = await fixture(t);
  const path = '/api/settings/personal-cli-tools';
  const save = () => client.put(path, { data: { enabled: false } });
  const directory = join(dataDir, 'agent');
  await chmod(directory, 0o500);
  let failed;
  try { failed = await save(); } finally { await chmod(directory, 0o700); }
  assert.equal((await (await client.get(path)).json()).enabled, true);
  assert.equal((await save()).status(), 200);
  assert.equal((await (await client.get(path)).json()).enabled, false);
  assert.equal(failed.status(), 500);
  await checkIncident(dataDir, failed, /permission/i);
});
