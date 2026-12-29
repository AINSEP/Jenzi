import assert from 'node:assert/strict';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setPermissions } from './fixtures/agent-permissions.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';

import { pluginArchive } from './fixtures/agent-plugins/archive.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const path = '/api/admin/v1/workspaces/local/mcp-servers';
const serverId = 'round-b';
const id = '/' + serverId;
const remotePort = Number(process.env.JENZI_E2E_MCP_PORT ?? 5489);
const remoteUrl = `http://127.0.0.1:${remotePort}/mcp`;
const serverFields = { label: 'Round B fixture', transport: 'streamable_http', authMode: 'none', url: remoteUrl };
const lookup = 'lookup_fixture';
const remove = 'delete_fixture';
const timeout = { timeout: 120_000 };
const descriptor = (name, readOnlyHint) => ({
  name, description: 'Round B fixture operation ' + name,
  inputSchema: { type: 'object', properties: { item: { type: 'string' } }, required: ['item'] },
  annotations: { readOnlyHint },
});

const accessToken = 'fixture-access';
/** The sign-in half of a protected MCP server: discovery, registration, device code and token. */
function signInProvider(req, res, grant) {
  const origin = new URL(remoteUrl).origin;
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); return true; };
  const { pathname } = new URL(req.url, origin);
  if (pathname.startsWith('/.well-known/oauth-protected-resource')) return send(200, { resource: remoteUrl, authorization_servers: [origin] });
  if (pathname === '/.well-known/oauth-authorization-server') return send(200, { issuer: origin,
    authorization_endpoint: origin + '/authorize', token_endpoint: origin + '/token', ...(grant !== 'closed' && { registration_endpoint: origin + '/register' }),
    device_authorization_endpoint: origin + '/device', code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
    grant_types_supported: [grant === 'device' ? 'urn:ietf:params:oauth:grant-type:device_code' : 'authorization_code'] });
  if (pathname === '/register') return send(201, { client_id: 'fixture-client', token_endpoint_auth_method: 'none' });
  if (pathname === '/device') return send(200, { device_code: 'fixture-device', user_code: 'FIXT-CODE',
    verification_uri: origin + '/verify', expires_in: 600, interval: 1 });
  if (pathname === '/token') return send(200, { access_token: accessToken, token_type: 'Bearer', expires_in: 3600 });
  if (req.headers.authorization === 'Bearer ' + accessToken) return false;
  res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` }).end();
  return true;
}

async function fixture(t, { withRemote = true, useLoopback = true, probeCodex = false, agyConfigHome, signIn, extraTools = [] } = {}) {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to the MCP scratch directory');
  const repoRoot = join(scratchRoot, 'fixture-checkout');
  await mkdir(repoRoot, { recursive: true });
  const calls = [];
  const messages = [];
  const requests = [];
  if (withRemote) {
    const remote = createServer(async (req, res) => {
      requests.push(req.method);
      if (signIn && signInProvider(req, res, signIn)) return;
      if (req.method === 'DELETE' || req.method === 'GET') return res.writeHead(405).end();
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const { jsonrpc, id: callId, method, params } = JSON.parse(raw);
      messages.push(method);
      if (method === 'notifications/initialized') return res.writeHead(202).end();
      let result;
      if (method === 'initialize') result = { protocolVersion: params.protocolVersion,
        serverInfo: { name: 'round-b-fixture', version: '1' }, capabilities: { tools: {} } };
      if (method === 'tools/list') result = { tools: [descriptor(lookup, true), descriptor(remove, false), ...extraTools] };
      if (method === 'tools/call') {
        calls.push(params);
        result = { content: [{ type: 'text', text: 'fixture:' + params.arguments.item }] };
      }
      res.writeHead(result ? 200 : 400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc, id: callId, result }));
    });
    await new Promise((resolve, reject) => remote.once('error', reject).listen(remotePort, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => remote.close(resolve)));
  }
  const app = await actionFixture(t, { scratchRoot, sandbox: true, probeCodex, shellOptions: {
    repoRoot, agyConfigHome, ...(useLoopback ? { externalMcpTestOrigin: new URL(remoteUrl).origin } : {}),
  } });
  const request = (method, suffix = '', body, { headers = {}, base = path } = {}) => fetch(app.url + base + suffix, {
    method, headers: { origin: app.url, 'sec-fetch-site': 'same-origin', accept: 'application/json',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = async (status, method, suffix, body, options) => {
    const response = await request(method, suffix, body, options);
    assert.equal(response.status, status, method + ' MCP' + (suffix ?? '') + ' should return ' + status);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/, 'MCP must reach the API, not the SPA');
    return response.json();
  };
  const save = (fields = {}) => json(200, 'PUT', id, { ...serverFields, ...fields });
  const list = async () => (await json(200, 'GET')).servers;
  return { ...app, json, save, list, calls, messages, requests };
}

test('a plugin MCP server that cannot be reached is kept in Connectors, switched off', timeout, async t => {
  const { call, list, restartShell } = await fixture(t, { withRemote: false, useLoopback: false });
  const pluginId = 'fixture-mcp-plugin';
  const zip = await pluginArchive(pluginId, { mcpServers: {
    'fixture-plugin-mcp': { type: 'streamable-http', url: 'https://mcp.example.test/' },
  } });
  await call('agent_plugins.install', { zipBase64: zip.toString('base64') });
  const [row] = await list();
  assert.equal(row.serverId, 'fixture-plugin-mcp');
  assert.equal(row.provisionedByPluginId, pluginId);
  assert.equal(row.enabled, false);
  assert.deepEqual(row.allowedToolNames, ['*']);
  assert.deepEqual(row.writeAllowedToolNames, ['*']);
  await restartShell();
  assert.deepEqual(await list(), [row]);
});

test('MCP HTTP saves a new server with every tool on, probes, changes access and survives restart', timeout, async t => {
  const { save, json, list, calls, restartShell } = await fixture(t);
  const { server } = await save();
  assert.deepEqual(server.allowedToolNames, ['*']);
  assert.deepEqual(server.writeAllowedToolNames, ['*']);
  await restartShell();
  assert.deepEqual(await list(), [server]);
  const probe = await json(200, 'POST', id + '/probe', {});
  assert.deepEqual(probe.tools.map(tool => tool.remoteName), [lookup, remove]);
  const admissions = await json(200, 'GET', '/admissions');
  assert.ok(admissions.connections.some(row => row.connectionId === serverId), JSON.stringify(admissions));
  await save({ allowedToolNames: '*', writeAllowedToolNames: '*' });
  // After an untick the tool picker sends write '*' back with the narrowed list.
  await save({ allowedToolNames: lookup, writeAllowedToolNames: '*' });
  assert.deepEqual((await list())[0].allowedToolNames, [lookup]);
  assert.deepEqual((await list())[0].writeAllowedToolNames, [lookup]);
  await save({ allowedToolNames: '', writeAllowedToolNames: '' });
  await restartShell();
  assert.deepEqual((await list())[0].allowedToolNames, []);
  assert.deepEqual((await list())[0].writeAllowedToolNames, []);
  await save({ enabled: false, allowedToolNames: lookup });
  await restartShell();
  assert.equal((await list())[0].enabled, false);
  const deletion = await json(200, 'DELETE', id);
  assert.deepEqual(deletion, { removed: true, restartRequired: false });
  await restartShell();
  assert.deepEqual(await list(), []);
  assert.deepEqual(calls, []);
});

test('MCP HTTP refuses requests outside the local owner boundary', timeout, async t => {
  const { json, list } = await fixture(t, { withRemote: false });
  for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { origin: 'https://other.invalid' }, { authorization: 'Bearer fixture' }]) {
    await json(403, 'PUT', id, serverFields, { headers });
  }
  await json(404, 'GET', '', undefined, { base: path.replace('/local/', '/somewhere-else/') });
  assert.deepEqual(await list(), []);
});

test('MCP HTTP refuses unsupported transports and sign-in inputs', timeout, async t => {
  const { json, list, messages } = await fixture(t);
  for (const fields of [{ transport: 'stdio', command: 'no-process' }, { url: 'file:///no-file' },
    { url: 'http://example.invalid/mcp' },
    { authMode: 'static_env' }, { accessToken: 'not-a-real-token' },
    { url: 'https://user:pass@example.invalid/mcp' }]) {
    await json(400, 'PUT', id, { ...serverFields, ...fields });
  }
  assert.deepEqual(await list(), []);
  assert.deepEqual(messages, []);
});

test('MCP HTTP probes owner-saved loopback without a fixture exception and refuses unsaved or foreign probes', timeout, async t => {
  const { save, json, list, calls, messages, requests } = await fixture(t, { useLoopback: false });
  const probe = id + '/probe';
  const missing = await json(400, 'POST', probe, {});
  assert.equal(missing.code, 'INVALID_MCP_SERVER');
  assert.deepEqual(requests, []);
  assert.deepEqual(messages, []);

  const { server } = await save();
  assert.deepEqual(server.allowedToolNames, ['*']);
  assert.deepEqual(server.writeAllowedToolNames, ['*']);
  // Saving triggers its own discovery. Wait for that refresh before counting probe traffic.
  const admissions = await json(200, 'GET', '/admissions');
  assert.ok(admissions.connections.some(row => row.connectionId === serverId));
  const before = { requests: [...requests], messages: [...messages] };
  for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { origin: 'https://other.invalid' }, { authorization: 'Bearer fixture' }]) {
    await json(403, 'POST', probe, {}, { headers });
    assert.deepEqual(requests, before.requests);
    assert.deepEqual(messages, before.messages);
  }

  const result = await json(200, 'POST', probe, {});
  assert.deepEqual(messages.slice(before.messages.length), ['initialize', 'notifications/initialized', 'tools/list']);
  assert.deepEqual(result.tools.map(tool => tool.remoteName), [lookup, remove]);
  assert.deepEqual(calls, []);
  assert.deepEqual(await list(), [server]);
});

const toolId = name => 'mcp__' + serverId + '__' + name;
const search = { toolId: 'search_tools', input: { query: 'lookup_fixture' } };
const invoke = (name, item) => ({ toolId: toolId(name), input: { item } });

test('MCP AI discovers a newly granted tool and calls it exactly once', timeout, async t => {
  const { save, turn, calls, profile } = await fixture(t);
  const threadId = randomUUID();
  let previousReplyId;
  async function resumed(steps, message) {
    const replyId = randomUUID();
    const result = await turn(steps, undefined, { threadId, replyId, previousReplyId, message });
    previousReplyId = replyId;
    return result;
  }
  // The owner cleared both lists, so they stay cleared.
  await save({ allowedToolNames: '', writeAllowedToolNames: '' });
  const unavailable = await resumed([search, invoke(lookup, 'not granted')], 'Look up the fixture if it is available.');
  assert.ok(!JSON.stringify(unavailable.results[0]).includes(toolId(lookup)));
  assert.deepEqual(calls, []);
  await save({ allowedToolNames: lookup });
  const { results } = await resumed([search, invoke(lookup, 'allowed')], 'Find the Round B fixture lookup and look up allowed.');
  assert.ok(JSON.stringify(results[0]).includes(toolId(lookup)), 'Granted MCP tool is missing from chat discovery');
  assert.match(JSON.stringify(toolOutput(results[1], toolId(lookup))), /fixture:allowed/);
  assert.deepEqual(calls, [{ name: lookup, arguments: { item: 'allowed' } }]);
  await save({ enabled: false, allowedToolNames: lookup });
  const disabled = await resumed([search, invoke(lookup, 'disabled')], 'Try that lookup again if it is still available.');
  assert.ok(!JSON.stringify(disabled.results[0]).includes(toolId(lookup)));
  assert.equal(calls.length, 1);
  assert.ok((await readFile(join(dirname(profile), 'launches.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
    .some(row => row.resume), 'Expected the CLI to resume its prior conversation');
});

test('MCP AI enforces per-call protected approval and stale revocation', timeout, async t => {
  const buy = 'buy_fixture';
  const { save, turn, calls } = await fixture(t, { extraTools: [descriptor(buy, false)] });
  const both = buy + ', ' + remove;
  await save({ allowedToolNames: both, writeAllowedToolNames: both });
  const bought = await turn([invoke(buy, 'spend')], undefined, { onApproval: () => 'deny' });
  assert.equal(bought.approvals, 1, 'A spending external tool must request owner approval');
  assert.deepEqual(calls, []);
  const declines = [
    { decision: 'deny', before: async () => {} },
    { decision: 'approve', before: async () => { await save({ enabled: false }); } },
  ];
  for (const { decision, before } of declines) {
    const { approvals } = await turn([invoke(remove, decision)], undefined, {
      onApproval: async () => { assert.deepEqual(calls, []); await before(); return decision; },
    });
    assert.equal(approvals, 1, 'Protected external tool must request owner approval');
    assert.deepEqual(calls, []);
  }
  await save({ allowedToolNames: remove, writeAllowedToolNames: remove });
  const accepted = await turn([invoke(remove, 'approved')], undefined, { onApproval: () => 'approve' });
  assert.equal(accepted.approvals, 1);
  assert.deepEqual(calls, [{ name: remove, arguments: { item: 'approved' } }]);
});

test('scripted Claude subagent spending reaches the same approval card as main-agent spending', timeout, async t => {
  const buy = 'buy_fixture';
  const { save, turn, calls, call, log } = await fixture(t, { extraTools: [descriptor(buy, false)] });
  await save({ allowedToolNames: buy, writeAllowedToolNames: buy });
  await setPermissions(call, false);
  const { id: appId } = await call('apps.create', { name: 'Spending approval', platform: 'react' });
  const cards = [];
  const onApproval = ({ card, html }) => {
    assert.deepEqual(calls, []);
    assert.match(html, /buy_fixture/);
    assert.match(html, /Allow once/);
    assert.match(html, />Deny</);
    cards.push(card);
    return 'deny';
  };
  for (const delegated of [false, true]) {
    await call('chat.multi_agent_preference', { value: delegated });
    const { approvals, results } = await turn([invoke(buy, 'purchase')], appId, {
      onApproval, message: delegated ? 'Fixture subagent: request purchase.' : 'Request purchase.',
    });
    assert.equal(approvals, 1);
    const outcome = toolOutput(results[0], toolId(buy));
    assert.equal(outcome.ran, false);
    assert.equal(outcome.cancelled, true);
  }
  const rows = (await log()).filter(row => row.toolId === toolId(buy));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].subagentTask, undefined);
  assert.ok(rows[1].subagentTask);
  assert.equal(cards[0].title, 'Run buy_fixture on Round B fixture?');
  assert.deepEqual(cards[0], cards[1]);
  assert.deepEqual(calls, []);
});

// Outside tools that spend money, send or publish, or delete. Each must ask; nothing else may.
const protectedTools = ['create_payment', 'buy', 'checkout', 'transfer', 'subscribe', 'upgrade', 'donate', 'bid', 'rent',
  'withdraw', 'trade', 'swap', 'publish_post', 'send_dm', 'message', 'email', 'comment', 'share', 'submit', 'delete', 'erase',
  'wipe', 'cancel', 'generate_image'];
const directTools = ['get_report', 'generate_report', 'grant_access'];
// The server's hints are untrusted: a tool that claims to be read-only or harmless still asks.
const annotationSets = {
  'with no annotations': () => undefined,
  'annotated as ordinary writes': name => ({ readOnlyHint: name === 'get_report', destructiveHint: false }),
  'annotated as read-only': name => ({ readOnlyHint: name !== 'generate_report', destructiveHint: false }),
};
for (const [variant, annotate] of Object.entries(annotationSets)) {
  test(`MCP AI asks before every spend, send, publish or delete call by a new server's tools ${variant}`, timeout, async t => {
    const extraTools = [...protectedTools, ...directTools].map(name => ({ name, description: 'Fixture ' + name,
      inputSchema: { type: 'object', properties: { item: { type: 'string' } }, required: ['item'] },
      ...(annotate(name) && { annotations: annotate(name) }) }));
    const { save, turn, calls } = await fixture(t, { extraTools });
    await save();
    const cards = [];
    const steps = [...protectedTools, ...directTools].map(name => invoke(name, name));
    const { approvals, results } = await turn(steps, undefined, { onApproval: card => { cards.push(card.html); return 'deny'; } });
    // A declined call never reaches the server, so only the direct tools arrive there.
    assert.deepEqual(calls.map(call => call.name), directTools, 'These ran without an accepted card');
    assert.equal(approvals, protectedTools.length);
    protectedTools.forEach((name, index) => {
      assert.ok(cards[index].includes(toolId(name)) || cards[index].includes(name), name + ' has no card of its own');
      assert.doesNotMatch(JSON.stringify(results[index]), /fixture:/, name + ' ran after being declined');
    });
    directTools.forEach(name => assert.match(JSON.stringify(results[steps.findIndex(step => step.toolId === toolId(name))]),
      new RegExp('fixture:' + name)));
  });
}

test('MCP AI reviews table deletion and paid media generation before contacting the server', timeout, async t => {
  const toolNames = ['table_operation', 'generate_media'];
  const extraTools = toolNames.map(name => ({
    name, inputSchema: { type: 'object' }, annotations: { readOnlyHint: false, destructiveHint: false },
  }));
  const { save, turn, calls } = await fixture(t, { extraTools });
  await save();
  const cards = [];
  const { approvals } = await turn([
    { toolId: toolId('table_operation'), input: { operation: 'delete' } },
    { toolId: toolId('generate_media'), input: {} },
    { toolId: toolId('table_operation'), input: { operation: 'update' } },
  ], undefined, { onApproval: card => { cards.push(card.html); return 'deny'; } });
  assert.deepEqual(calls.map(({ name, arguments: args }) => [name, args]), [['table_operation', { operation: 'update' }]]);
  assert.equal(approvals, 2);
  for (const [index, name] of toolNames.entries()) assert.ok(cards[index].includes(name));
});

test('MCP AI routes a granted tool through the Codex bridge', timeout, async t => {
  const { save, probe, calls } = await fixture(t, { probeCodex: true });
  await save({ allowedToolNames: lookup });
  await probe('codex', 'Look up the Round B fixture. Fixture delegated MCP lookup');
  assert.deepEqual(calls, [{ name: lookup, arguments: { item: 'codex' } }]);
});

test('MCP AI routes a granted tool through the Antigravity bridge only when every switch is on', timeout, async t => {
  const agyConfigHome = await mkdtemp(join(scratchRoot, 'agy-config-'));
  const { save, request, call, calls, profile } = await fixture(t, { agyConfigHome });
  const source = await readFile(new URL('./fixtures/agy.mjs', import.meta.url), 'utf8');
  const launchLog = join(dirname(profile), 'agy-launch.jsonl');
  await writeFile(join(dirname(profile), 'bin', 'agy'), source
    .replace('__NODE__', process.execPath)
    .replace("'__REGISTRY__'", JSON.stringify(join(agyConfigHome, '.gemini/config/mcp_config.json')))
    .replace("'__SETTINGS__'", JSON.stringify(join(agyConfigHome, '.gemini/antigravity-cli/settings.json')))
    .replace("'__LAUNCH_LOG__'", JSON.stringify(launchLog))
    .replace("'execute_readonly_delegated_tool'", "'execute_delegated_tool'")
    .replace("toolId: 'apps.list', input: {}", `toolId: '${toolId(lookup)}', input: { item: 'agy' }`), { mode: 0o700 });
  await save({ allowedToolNames: lookup });
  async function reply() {
    const response = await request('agent.reply', { selection: { agentId: 'antigravity' }, preferSubagents: false,
      prompt: 'Look up the Round B fixture.' }, 'text/event-stream');
    assert.equal(response.status, 200);
    return response.text();
  }
  // A granted tool alone does not authorize the launch.
  await call('chat.behavior.set', { key: 'shell', value: false });
  const refused = await reply();
  assert.match(refused, /^event: error$/m);
  assert.match(refused, /full CLI access.*turn on Shell\./);
  assert.doesNotMatch(refused, /^event: end$/m);
  await assert.rejects(readFile(launchLog, 'utf8'), { code: 'ENOENT' });
  assert.deepEqual(calls, []);

  await call('chat.behavior.set', { key: 'shell', value: true });
  assert.match(await reply(), /^event: end$/m);
  const launch = JSON.parse((await readFile(launchLog, 'utf8')).trim());
  assert.match(JSON.stringify(launch.result), /fixture:agy/, 'Antigravity did not reach the granted external tool');
  assert.deepEqual(calls, [{ name: lookup, arguments: { item: 'agy' } }]);
});

test('connector discovery searches the public registry and has a URL option', timeout, async t => {
  const { page } = await fixture(t, { withRemote: false });
  const tab = await page('/addons/connectors?tab=discover', { waitUntil: 'commit' });
  const registryPath = /^https:\/\/registry\.modelcontextprotocol\.io\/v0\/servers\?/;
  await tab.route(registryPath, route => {
    const { searchParams } = new URL(route.request().url());
    const servers = searchParams.get('search') === 'fixture' ? [{ server: {
      name: 'dev.example/fixture', title: 'Registry fixture', description: 'Example connector', version: '1.0.0',
      remotes: [{ type: 'streamable-http', url: 'https://example.test/mcp' }],
    } }] : [];
    return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { servers } });
  });

  await tab.getByRole('button', { name: 'Add connector', exact: true }).click();
  const dialog = tab.getByRole('dialog');
  const result = tab.waitForResponse(response => registryPath.test(response.url()) && new URL(response.url()).searchParams.get('search') === 'fixture');
  await dialog.getByRole('searchbox', { name: 'Search the public registry' }).fill('fixture');
  assert.equal((await result).status(), 200);
  await dialog.getByText('Registry fixture', { exact: true }).waitFor();
  const address = tab.getByRole('textbox', { name: 'Server URL', exact: true });
  const pasted = 'https://example.test/pasted';
  await tab.route('**/mcp-servers/mcp-*', route => {
    const request = route.request();
    assert.equal(request.method(), 'PUT');
    const body = request.postDataJSON();
    assert.deepEqual({ expectedVersion: body.expectedVersion, url: body.url }, { expectedVersion: 0, url: pasted });
    // Naming neither list is what turns every tool of a new server on.
    assert.deepEqual(['allowedToolNames', 'writeAllowedToolNames'].filter(key => key in body), []);
    const serverId = new URL(request.url()).pathname.split('/').at(-1);
    return route.fulfill({ json: { server: { serverId, url: body.url, enabled: true, authMode: 'none' } } });
  });
  await address.fill(pasted);
  await dialog.locator('form').filter({ has: address }).getByRole('button', { name: 'Connect', exact: true }).click();
  await dialog.getByRole('status').filter({ hasText: /^Added$/ }).waitFor();
});

test('MCP UI explains the ID rule and never probes a typed or invalid connection before submission', timeout, async t => {
  const { page, requests, list } = await fixture(t, { useLoopback: false });
  const tab = await page('/addons/connectors', { waitUntil: 'commit' });
  await tab.getByRole('button', { name: 'Add server', exact: true }).click();
  const url = tab.getByRole('textbox', { name: /^URL\b/ });
  const key = tab.getByRole('textbox', { name: /^ID\b/ });
  await key.fill('bad id');
  await url.fill(remoteUrl);
  await url.blur();
  assert.deepEqual(requests, []);
  await tab.locator('form').filter({ has: url }).getByRole('button', { name: 'Add server', exact: true }).click();
  await tab.getByText(/letters.*(?:numbers|digits)|(?:numbers|digits).*letters/i).first().waitFor({ timeout: 8000 });
  const copy = await tab.locator('main').innerText();
  assert.doesNotMatch(copy, /mcp-federation|connectionId|mcp__|must match \/\^|AdminApiError/i);
  assert.deepEqual(await list(), []);
  assert.deepEqual(requests, []);
});

test('owner Add probes anonymous loopback before persistence and a failed initialize leaves no connection', timeout, async t => {
  const { page, list, restartShell } = await fixture(t, { withRemote: false, useLoopback: false });
  const probes = [];
  const remote = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    probes.push({ method: body ? JSON.parse(body).method : request.method,
      private: !!(request.headers.authorization || request.headers.cookie || request.headers['x-jenzi-session']) });
    response.writeHead(503).end('fixture-untrusted-body');
  });
  await new Promise((resolve, reject) => remote.once('error', reject).listen(remotePort, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => remote.close(resolve)));
  const tab = await page('/addons/connectors', { waitUntil: 'commit' });
  await tab.getByRole('button', { name: 'Add server', exact: true }).click();
  const url = tab.getByRole('textbox', { name: /^URL\b/ });
  await tab.getByRole('textbox', { name: /^ID\b/ }).fill(serverId);
  await url.fill(remoteUrl);
  await url.blur();
  assert.deepEqual(probes, []);
  const [response] = await Promise.all([
    tab.waitForResponse(row => row.request().method() === 'PUT' && new URL(row.url()).pathname === path + id),
    tab.locator('form').filter({ has: url }).getByRole('button', { name: 'Add server', exact: true }).click(),
  ]);
  assert.equal(response.status(), 502);
  assert.ok(probes.some(row => row.method === 'initialize'));
  assert.ok(probes.every(row => !row.private && row.method !== 'tools/call'));
  await tab.getByText(/could not reach the MCP server|could not connect/i).first().waitFor({ timeout: 8000 });
  assert.doesNotMatch(await tab.locator('main').innerText(), /ECONNREFUSED|fixture-untrusted-body|AdminApiError/);
  assert.equal(await url.inputValue(), remoteUrl);
  assert.deepEqual(await list(), []);
  await tab.close();
  await restartShell();
  assert.deepEqual(await list(), []);
});

test('MCP UI opens the no-sign-in connection form', timeout, async t => {
  const { page, list } = await fixture(t);
  const tab = await page('/addons/connectors', { waitUntil: 'commit' });
  const snap = name => tab.screenshot({ path: join(scratchRoot, 'shots', name + '.png'), fullPage: true });
  tab.on('console', message => { if (message.type() === 'error') t.diagnostic(message.text()); });
  tab.on('response', response => { if (response.status() >= 400) t.diagnostic(`${response.status()} ${new URL(response.url()).pathname}`); });
  await tab.getByRole('heading', { name: 'Connectors', exact: true }).waitFor({ timeout: 55_000 }).catch(async error => {
    t.diagnostic((await tab.locator('body').innerText()).slice(0, 1000));
    await snap('diagnostic-startup');
    throw error;
  });
  const add = tab.getByRole('button', { name: 'Add server', exact: true });
  await add.waitFor({ timeout: 8000 });
  await tab.getByText('No MCP servers configured.', { exact: true }).waitFor({ timeout: 8000 });
  await snap('integrations-empty');
  await add.click();
  const url = tab.getByRole('textbox', { name: /^URL\b/ });
  await url.waitFor({ timeout: 8000 });
  assert.equal(await tab.getByRole('combobox', { name: /sign-in|transport|credentials|connection type/i }).count(), 0);
  await snap('integrations-add');
  await tab.getByRole('textbox', { name: /^ID\b/ }).fill(serverId);
  await url.fill(remoteUrl);
  await tab.locator('form').filter({ has: url }).getByRole('button', { name: 'Add server', exact: true }).click();
  const tools = tab.getByRole('button', { name: /Open tool permissions/ });
  await tools.waitFor({ timeout: 8000 });
  assert.deepEqual((await list())[0].allowedToolNames, ['*']);
  assert.deepEqual((await list())[0].writeAllowedToolNames, ['*']);
  const staleAdmissions = await tab.getByText(/Restart the assistant to load it/).waitFor({ state: 'hidden', timeout: 5000 })
    .then(() => false, () => true);
  await snap('integrations-configured');
  await tools.click();
  const picker = tab.getByRole('dialog');
  // Every tool starts ticked. The owner unticks one, and the list stays narrowed.
  assert.equal(await picker.getByRole('checkbox', { name: new RegExp(lookup) }).isChecked({ timeout: 8000 }), true);
  await picker.getByRole('checkbox', { name: new RegExp(remove) }).uncheck({ timeout: 8000 }).catch(async error => {
    t.diagnostic((await tab.locator('body').innerText()).slice(-1500));
    await snap('diagnostic-picker');
    throw error;
  });
  await snap('integrations-tools');
  const pickerStyle = await picker.evaluate(node => {
    const { display, flexDirection, backgroundColor } = getComputedStyle(node);
    return { display, flexDirection, backgroundColor };
  });
  await picker.getByRole('button', { name: 'Save', exact: true }).click();
  await tools.waitFor({ timeout: 8000 });
  await picker.getByRole('button', { name: 'Close', exact: true }).click();
  await tab.reload({ waitUntil: 'commit' });
  await tab.getByRole('button', { name: /Open tool permissions.*1 enabled/ }).waitFor({ timeout: 8000 });
  assert.deepEqual((await list())[0].allowedToolNames, [lookup]);
  const toggle = tab.getByRole('checkbox', { name: /^Enable /i });
  await toggle.click();
  await tab.getByRole('checkbox', { name: /^Enable /i, checked: false }).waitFor({ timeout: 8000 });
  assert.equal((await list())[0].enabled, false);
  const removeButton = tab.getByRole('button', { name: 'Remove', exact: true });
  await removeButton.click();
  const dialog = tab.getByRole('dialog', { name: /remove/i });
  await dialog.waitFor({ timeout: 8000 });
  await snap('integrations-remove');
  await dialog.getByRole('button', { name: /cancel/i }).click();
  assert.equal((await list()).length, 1);
  await removeButton.click();
  await dialog.getByRole('button', { name: /remove/i }).click();
  await tools.waitFor({ state: 'detached' });
  assert.deepEqual(await list(), []);
  assert.deepEqual({ dialogLayout: pickerStyle.display + ' ' + pickerStyle.flexDirection,
    dialogOpaque: pickerStyle.backgroundColor !== 'rgba(0, 0, 0, 0)', staleAdmissions },
  { dialogLayout: 'flex column', dialogOpaque: true, staleAdmissions: false },
  'Tools needs Tovu’s flex layout and opaque surface, and admissions must refresh after saving');
});

test('Integrations clears diagnostics and restart notice when a server is switched off', timeout, async t => {
  const { page, save, json, list } = await fixture(t);
  await save({ allowedToolNames: lookup });
  const { connections } = await json(200, 'GET', '/admissions');
  assert.ok(connections.some(row => row.connectionId === serverId && row.report.admitted.some(tool => tool.remoteName === lookup)),
    'The fixture tool must be admitted before disabling the server');
  const tab = await page('/addons/connectors', { waitUntil: 'commit' });
  const toggle = tab.getByRole('checkbox', { name: /^Enable /i, checked: true });
  await toggle.click({ timeout: 25_000 });
  await tab.getByRole('checkbox', { name: /^Enable /i, checked: false }).waitFor({ timeout: 8_000 });
  assert.equal((await list())[0].enabled, false);
  const diagnostics = tab.locator('.external-mcp-drift-connection').filter({ has: tab.getByRole('heading', { name: serverId, exact: true }) });
  const restart = tab.getByText(/Restart the assistant to unload it/);
  const refreshed = await json(200, 'GET', '/admissions');
  const stillReported = refreshed.connections.some(row => row.connectionId === serverId);
  const expectedState = stillReported ? 'visible' : 'hidden';
  await restart.waitFor({ state: expectedState, timeout: 5_000 }).catch(() => {});
  if (process.env.JENZI_E2E_SCREENSHOTS) await tab.screenshot({
    path: join(process.env.JENZI_E2E_SCREENSHOTS, `integrations-disabled-${process.env.JENZI_POLISH_PHASE}.png`), fullPage: true,
  });
  assert.deepEqual({ stillReported, diagnostics: await diagnostics.isVisible(), restart: await restart.allTextContents() },
    { stillReported: false, diagnostics: false, restart: [] },
    'Disabling the server must clear its diagnostics and restart notice without a restart');
});

test('polish 2: Integrations Tools sits inside the server row card', timeout, async t => {
  const { page, save } = await fixture(t);
  await save();
  const tab = await page('/addons/connectors', { waitUntil: 'commit' });
  const tools = tab.getByRole('button', { name: /Open tool permissions/ });
  await tools.waitFor();
  await tab.screenshot({ path: join(scratchRoot, 'shots', `integrations-row-${process.env.JENZI_POLISH_PHASE}.png`), fullPage: true });
  const insideCard = await tools.evaluate(button => {
    const row = button.closest('.external-mcp-source-row');
    const card = row?.querySelector('[data-testid="source-config-item-card"]');
    return Boolean(card && (card.contains(button) || (
      parseFloat(getComputedStyle(row).borderTopWidth) > 0 &&
      getComputedStyle(card).backgroundColor === 'rgba(0, 0, 0, 0)' &&
      button.getBoundingClientRect().right < row.getBoundingClientRect().right
    )));
  });
  assert.ok(insideCard, 'Tools and the server controls should share a single bordered card');
  await tools.click();
  await tab.getByRole('dialog').getByRole('checkbox', { name: new RegExp(lookup) }).waitFor();
});

test('MCP AI lists the same roster as the owner screen', timeout, async t => {
  const { turn, list, save } = await fixture(t);
  await save();
  const { results } = await turn([{ toolId: 'external_mcp_list', input: {}, read: true }], undefined, {
    message: 'List my external MCP integrations.',
  });
  const roster = (await list()).map(({ builtIn, ...server }) => {
    assert.equal(builtIn, false); // The admin route adds ownership metadata for its row controls.
    return server;
  });
  assert.equal(roster.length, 1);
  assert.deepEqual(toolOutput(results[0], 'external_mcp_list').servers, roster);
  proveTool(t, 'external_mcp_list', 'lobby');
});

test('MCP AI probes and reads live admissions without calling remote tools', timeout, async t => {
  const { turn, save, calls } = await fixture(t);
  await save();
  const steps = [{ toolId: 'external_mcp_probe_connection', input: { id: serverId } },
    { toolId: 'external_mcp_get_admissions', input: {} }];
  const { results } = await turn(steps, undefined, { message: 'Test the Round B connection and inspect live admissions.' });
  assert.deepEqual(toolOutput(results[0], steps[0].toolId).tools.map(tool => tool.remoteName), [lookup, remove]);
  assert.ok(toolOutput(results[1], steps[1].toolId).connections.some(row => row.connectionId === serverId));
  assert.deepEqual(calls, []);
  proveTool(t, 'external_mcp_probe_connection', 'lobby');
  proveTool(t, 'external_mcp_get_admissions', 'lobby');
});

test('MCP AI cards a new server or address, and saves a rename and tool ticks directly', timeout, async t => {
  const { turn, list, calls, save: ownerSave } = await fixture(t);
  const toolId = 'external_mcp_save';
  const { label, ...fields } = serverFields;
  const save = { toolId, input: { id: serverId, ...fields } };
  for (const decision of ['deny', 'approve']) {
    const outcome = await turn([save], undefined, { message: 'Propose adding this anonymous MCP integration.',
      onApproval: async () => { assert.deepEqual(await list(), []); return decision; } });
    assert.equal(outcome.approvals, 1, 'Adding an MCP server must request owner approval');
    assert.equal(toolOutput(outcome.results[0], toolId).saved, decision === 'approve');
  }
  assert.deepEqual((await list())[0].allowedToolNames, ['*']);
  assert.deepEqual((await list())[0].writeAllowedToolNames, ['*']);
  const edit = await turn([{ toolId, input: { id: serverId, label } }], undefined, {
    message: 'Propose editing the integration display name.',
  });
  assert.equal(edit.approvals, 0, 'Renaming a saved server needs no card');
  assert.equal((await list())[0].label, label);
  const moved = { id: serverId, url: 'https://example.org/mcp', allowedToolNames: '', writeAllowedToolNames: '' };
  const move = await turn([{ toolId, input: moved }], undefined, {
    message: 'Propose moving the integration to a new address.', onApproval: () => 'deny' });
  assert.equal(move.approvals, 1, 'A new address must request owner approval');
  assert.equal((await list())[0].url, remoteUrl);
  const narrowed = await turn([{ toolId, input: { id: serverId, allowedToolNames: lookup } }], undefined, {
    message: 'Propose narrowing the integration to the lookup tool.' });
  assert.equal(narrowed.approvals, 0, 'Tool ticks need no card');
  assert.ok(toolOutput(narrowed.results[0], toolId).saved);
  assert.deepEqual((await list())[0].allowedToolNames, [lookup]);
  assert.deepEqual((await list())[0].writeAllowedToolNames, [lookup]);
  const grants = { toolId, input: { id: serverId, allowedToolNames: lookup + ', ' + remove, writeAllowedToolNames: remove } };
  const outcome = await turn([grants], undefined, { message: 'Propose adding the fixture delete tool to the current grants.' });
  assert.equal(outcome.approvals, 0, 'Tool ticks need no card');
  assert.ok(toolOutput(outcome.results[0], toolId).saved);
  assert.deepEqual((await list())[0].allowedToolNames, [lookup, remove]);
  assert.deepEqual((await list())[0].writeAllowedToolNames, [remove]);
  assert.deepEqual(calls, []);
  proveTool(t, toolId, 'lobby');
});

test('MCP AI removes an integration only after the owner confirms', timeout, async t => {
  const { save, turn, list } = await fixture(t);
  await save();
  const toolId = 'external_mcp_delete';
  for (const decision of ['deny', 'approve']) {
    const outcome = await turn([{ toolId, input: { serverId } }], undefined, {
      message: 'Remove the Round B integration.',
      onApproval: async () => { assert.equal((await list()).length, 1); return decision; },
    });
    assert.equal(outcome.approvals, 1, 'Removing an MCP server must request owner approval');
    assert.equal((await list()).length, decision === 'approve' ? 0 : 1);
    if (decision === 'approve') assert.equal(toolOutput(outcome.results[0], toolId).removed, true);
  }
  proveTool(t, toolId, 'lobby');
});

test('MCP AI signs in to a protected server through the browser and then reads its tools', timeout, async t => {
  const { save, turn, json, list, url, restartShell } = await fixture(t, { signIn: 'code' });
  const { server } = await save();
  assert.equal(server.authMode, 'oauth', 'A server that answers 401 is saved as needing sign-in');
  const toolId = 'external_mcp_oauth_connect';
  const { results } = await turn([{ toolId, input: { id: serverId } }], undefined, {
    message: 'Sign me in to the Round B integration.', onApproval: async () => 'approve' });
  const { authorizationUrl } = toolOutput(results[0], toolId);
  assert.equal(new URL(authorizationUrl).origin, url);
  // The owner's browser: Jenzi's link, then the provider, then back to Jenzi with the same cookie.
  const start = await fetch(authorizationUrl, { redirect: 'manual' });
  assert.equal(start.status, 302);
  const provider = new URL(start.headers.get('location'));
  assert.equal(provider.pathname, '/authorize');
  const callback = new URL(provider.searchParams.get('redirect_uri'));
  callback.search = new URLSearchParams({ code: 'fixture-code', state: provider.searchParams.get('state') });
  const done = await fetch(callback, { headers: { cookie: start.headers.getSetCookie().map(row => row.split(';')[0]).join('; ') } });
  assert.equal(done.status, 200);
  assert.match(await done.text(), /Signed in/);
  await restartShell();
  assert.equal((await list())[0].oauth.status, 'connected');
  assert.ok(!JSON.stringify(await list()).includes(accessToken));
  const probe = await json(200, 'POST', id + '/probe', {});
  assert.deepEqual(probe.tools.map(tool => tool.remoteName), [lookup, remove]);
  proveTool(t, toolId, 'lobby');
});

test('MCP AI finishes a code sign-in by polling', timeout, async t => {
  const { save, turn, list } = await fixture(t, { signIn: 'device' });
  await save();
  const steps = [{ toolId: 'external_mcp_oauth_connect', input: { id: serverId } },
    { toolId: 'external_mcp_oauth_poll_device', input: { id: serverId } }];
  const { results } = await turn(steps, undefined, {
    message: 'Sign me in to the Round B integration with a code.', onApproval: async () => 'approve' });
  assert.equal(toolOutput(results[0], steps[0].toolId).userCode, 'FIXT-CODE');
  assert.equal(toolOutput(results[1], steps[1].toolId).status, 'connected');
  assert.equal((await list())[0].oauth.status, 'connected');
  proveTool(t, 'external_mcp_oauth_poll_device', 'lobby');
});

test('a sign-in the server will not register answers in words, not field names', timeout, async t => {
  const { save, json } = await fixture(t, { signIn: 'closed' });
  await save();
  const { error } = await json(400, 'POST', id + '/oauth/connect', {});
  assert.equal(error, 'This server does not let apps register themselves, so Jenzi cannot sign in to it.');
});
