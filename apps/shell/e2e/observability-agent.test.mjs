import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApi } from '../server/api.ts';
import { createPortPlan, listenTcp } from '../server/port-plan.ts';
import { toolOutput } from './action-fixture.mjs';

const scratch = fileURLToPath(new URL('../../../ADS-memory/.local-artifacts/obs-scratch/', import.meta.url));

async function fixture(t) {
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, 'agent-'));
  const dataDir = join(root, 'profile');
  // Test a simulated checkout beside the agent workspace. All writes stay inside obs-scratch.
  const repoRoot = join(root, 'checkout');
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  await Promise.all([repoRoot, home, bin].map(path => mkdir(path)));
  const fixture = await readFile(new URL('./fixtures/claude.mjs', import.meta.url), 'utf8');
  const launches = join(root, 'launches.jsonl');
  await writeFile(join(bin, 'claude'), fixture.replace(/'__LAUNCH_LOG__'/, JSON.stringify(launches)), { mode: 0o700 });
  await copyFile(new URL('./fixtures/claude-live.mjs', import.meta.url), join(bin, 'claude-live.mjs'));
  const keys = { HOME: home, PATH: bin + ':' + process.env.PATH, CODEX_HOME: join(home, '.codex') };
  const original = Object.fromEntries(Object.keys(keys).map(key => [key, process.env[key]]));
  Object.assign(process.env, keys);
  t.after(() => { for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  } });
  const portPlan = createPortPlan(5478, '5470-5479');
  const origin = 'http://127.0.0.1:' + portPlan.shellPort;
  const api = await createApi({ dataDir, repoRoot, origin, portPlan, agyConfigHome: home, folderPicker: { available: false, pick: async () => null } });
  const server = createServer((req, res) => api.handle(req, res, () => res.writeHead(404).end()));
  t.after(async () => {
    server.closeAllConnections();
    await Promise.all([new Promise(resolve => server.close(resolve)), api.close()]);
  });
  await listenTcp(server, portPlan.shellPort, '127.0.0.1');
  async function request(tool, input, accept = 'application/json') {
    return fetch(origin + '/api/tools/call', { method: 'POST',
      headers: { ...api.sessionHeaders(), origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', accept },
      body: JSON.stringify({ tool, input }) });
  }
  async function call(tool, input) {
    const response = await request(tool, input);
    assert.equal(response.status, 200);
    return response.json();
  }
  return { dataDir, origin, request, call, launches };
}

for (const platform of ['react', 'expo']) test('agent discovers and uses scoped log filters on ' + platform, { timeout: 45_000 }, async t => {
  const { dataDir, request, call, launches } = await fixture(t);
  const active = await call('apps.create', { name: 'Observability scope A', platform });
  const foreign = await call('apps.create', { name: 'Observability scope B', platform: 'react' });
  const baseline = await call('workspace.read_source', { id: active.id });
  const other = await call('workspace.read_source', { id: foreign.id });
  const reference = 'ERR-AAAA-1111-2222-3333';
  const second = 'ERR-BBBB-1111-2222-3333';
  const row = (seq, appId, revision, errorId) => ({
    seq, at: new Date().toISOString(), level: 'error', source: 'server',
    message: '[incident] Scoped action failed (error ' + errorId + ')', appId, revision, errorId,
  });
  await mkdir(join(dataDir, 'observability'), { recursive: true });
  await writeFile(join(dataDir, 'observability', 'incidents.jsonl'), [
    row(1, active.id, baseline.revision.revisionId, reference), row(2, foreign.id, other.revision.revisionId, second),
  ].map(entry => JSON.stringify(entry) + '\n').join(''), { mode: 0o600 });
  const target = randomUUID();
  const toolId = 'system_read_server_logs';
  const input = { level: 'error', limit: 20, contains: 'Scoped action failed' };
  const steps = [
    { toolId: 'describe_tool', input: { id: toolId }, mcp: true, target },
    { toolId, input, read: true, target },
  ];
  const response = await request('agent.reply', {
    prompt: 'Find ' + reference + '\nFixture tool calls ' + Buffer.from(JSON.stringify(steps)).toString('base64url'),
    id: active.id, selection: { agentId: 'claude', model: 'claude-sonnet-fixture' }, preferSubagents: false,
  }, 'text/event-stream');
  assert.equal(response.status, 200);
  const stream = await response.text();
  const recorded = (await readFile(launches, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse);
  const calls = recorded.filter(row => row.target === target);
  assert.deepEqual(calls.map(({ toolId, input }) => ({ toolId, input })), steps.map(({ toolId, input }) => ({ toolId, input })),
    'Expected discovery and one read through the real agent bridge. ' + JSON.stringify({ stream, fixtures: recorded.filter(row => row.fixtureError) }));
  const [discovery, lookup] = calls.map(({ result }) => result);
  assert.ok(!discovery.isError, JSON.stringify(discovery));
  const descriptor = discovery.structuredContent ?? JSON.parse(discovery.content[0].text);
  for (const filter of ['level', 'sinceIso', 'limit', 'contains', 'reference']) {
    assert.ok(Object.hasOwn(descriptor.inputSchema.properties, filter), filter);
    assert.match(descriptor.description, new RegExp('\\b' + filter + '\\b'));
  }
  assert.deepEqual(descriptor.inputExample, { level: input.level, limit: input.limit });
  const { entries, matched } = toolOutput(lookup, toolId);
  // An app chat reads the whole installation.
  assert.deepEqual(entries.map(row => [row.errorId, row.revision]).sort(),
    [[reference, baseline.revision.revisionId], [second, other.revision.revisionId]]);
  assert.equal(matched, 2);
  proveTool(t, toolId, 'workspace');
  assert.doesNotMatch(stream, /approval_request|event: error/);
  assert.deepEqual((await call('workspace.read_source', { id: active.id })).revision, baseline.revision);
  assert.deepEqual((await call('workspace.read_source', { id: foreign.id })).revision, other.revision);
});

test('agent opens Observability in the calling window', { timeout: 45_000 }, async t => {
  const { request, launches } = await fixture(t);
  const target = randomUUID();
  const windowId = randomUUID();
  const toolId = 'shell.open_page';
  const input = { page: 'observability' };
  const response = await request('agent.reply', {
    prompt: 'Open Observability\nFixture tool calls ' + Buffer.from(JSON.stringify([{ toolId, input, target }])).toString('base64url'),
    windowId, windowEvents: true, selection: { agentId: 'claude', model: 'claude-sonnet-fixture' }, preferSubagents: false,
  }, 'text/event-stream');
  const text = await response.text();
  const calls = (await readFile(launches, 'utf8')).trim().split('\n').map(JSON.parse).filter(row => row.target === target);
  assert.deepEqual(calls.map(({ toolId, input }) => ({ toolId, input })), [{ toolId, input }]);
  assert.ok(!calls[0].result.isError, 'The calling window cannot open Observability through shell.open_page. ' + JSON.stringify(calls[0].result));
  assert.deepEqual(toolOutput(calls[0].result, toolId), { route: '/observability', page: 'observability', queued: true });
  assert.match(text, /event: window\ndata: {"type":"navigate","route":"\/observability","actor":"agent","originAppId":null}/);
  assert.doesNotMatch(text, /approval_request|event: error/);
});

test('the assistant changes the same storage setting the shell reads', { timeout: 45_000 }, async t => {
  const { request, call, launches } = await fixture(t);
  const setting = { enabled: false, days: 40 };
  assert.deepEqual(await call('settings.storage_retention.get', {}), { enabled: true, days: 60 });
  const target = randomUUID();
  const steps = [
    { toolId: 'settings.storage_retention.set', input: setting, target },
    { toolId: 'settings.storage_retention.get', input: {}, read: true, target },
  ];
  const response = await request('agent.reply', {
    prompt: 'Set the automatic cleanup preference.\nFixture tool calls ' + Buffer.from(JSON.stringify(steps)).toString('base64url'),
    selection: { agentId: 'claude', model: 'claude-sonnet-fixture' }, preferSubagents: false,
  }, 'text/event-stream');
  assert.equal(response.status, 200);
  const stream = await response.text();
  const calls = (await readFile(launches, 'utf8')).trim().split('\n').map(JSON.parse).filter(row => row.target === target);
  assert.equal(calls.length, 2, stream);
  for (const { result, toolId } of calls) {
    assert.deepEqual(toolOutput(result, toolId), setting);
    proveTool(t, toolId, 'lobby');
  }
  assert.deepEqual(await call('settings.storage_retention.get', {}), setting);
});
