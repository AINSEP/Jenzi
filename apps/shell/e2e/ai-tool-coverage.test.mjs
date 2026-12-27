import assert from 'node:assert/strict';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import { META_TOOLS } from '@jini-ai/mcp';
import { AGENT_DEFS } from '@jini-ai/agent-runtime';
import * as catalogs from '@jini-ai/registry/tool-catalog-builder';
import { launchOptions } from '../src/shared/engine-policy.ts';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';

const assembled = [];
const capture = {};
function catalog(scope, registry, mcp = [], hidden = [], plugins = null) {
  const pluginLoaders = registry.filter(id => /^(agent_plugin_|agent_plugins\.read_skill$|skills\.)/.test(id));
  const unavailable = hidden.map(id => ({ id, reason: 'Private browser routing gate' }));
  if (plugins) for (const id of bundledGuidanceIds) {
    const tool = 'agent_plugin_' + id.replaceAll('-', '_');
    const record = plugins.find(row => row.id === id);
    if (!pluginLoaders.includes(tool)) unavailable.push({ id: tool, ...(record ? {} : { missingReviewedPayload: true }),
      reason: record?.enabled ? 'Not exposed in this scope' : record ? 'Bundled plugin is disabled' : 'Digest-verified payload not installed' });
  }
  capture[scope] = { registry, mcp, pluginLoaders, unavailable };
}
after(async () => {
  if (process.env.JENZI_TOOL_CATALOG) await writeFile(process.env.JENZI_TOOL_CATALOG, JSON.stringify(capture, null, 2) + '\n');
});
mock.module('@jini-ai/registry/tool-catalog-builder', { namedExports: {
  ...catalogs, buildToolCatalogQuery(required, options) {
    assembled.push(required.source.list());
    return catalogs.buildToolCatalogQuery(required, options);
  },
} });
const { isBrowserGate } = await import('../server/ainsep-tools.ts');
const { bundledGuidanceIds } = await import('../server/agent-guidance.ts');
const { actionFixture, toolOutput } = await import('./action-fixture.mjs');
const direct = (toolId, input) => ({ toolId, input, mcp: true });
const read = (toolId, input = {}) => ({ toolId, input, read: true });
const data = result => result?.structuredContent ?? JSON.parse(result.content[0].text);
const timeout = { timeout: 120_000 };
const noProvider = () => assert.fail('The tool audit must not call a real provider');
const model = 'claude-sonnet-fixture';
const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const sampleFile = 'web/src/main.jsx';
const query = text => direct('search_tools', { query: text });
const snapshot = { status: 'unavailable', reason: 'Synthetic sampler result' };

async function profile(t, options = {}) {
  assert.ok(scratchRoot);
  assert.equal(process.env.JENZI_E2E_REPO_LOCAL, '1');
  return actionFixture(t, { scratchRoot, sandbox: true, selectFixtureModel: model, shellOptions: {
    providerAdapters: { anthropic: noProvider, openai: noProvider, azure: noProvider, google: noProvider },
    skillFetch: noProvider, ...options,
  } });
}

async function installBrowserFixture(f) {
  const browser = join(f.isolated.home, '.local/share/ainsep');
  await mkdir(browser, { recursive: true });
  const entry = join(browser, 'companion.mjs');
  await copyFile(new URL('./fixtures/ainsep-bridge-companion.mjs', import.meta.url), entry);
  await copyFile(new URL('./fixtures/ainsep-bridge-descriptors.json', import.meta.url), join(browser, 'catalog.json'));
  await writeFile(join(browser, 'companion.json'), JSON.stringify({ schema: 1, node: process.execPath, entry }));
}

test('Advertised tools are discoverable and scripted calls execute', timeout, async t => {
  const f = await profile(t, { readMemorySnapshot: async () => snapshot });
  await installBrowserFixture(f);
  const { id } = await f.call('apps.create', { name: 'Tool proof', platform: 'react' });
  const { revision } = await f.call('workspace.read_source', { id });
  const source = "document.getElementById('root').textContent = 'tool proof';\n// " + 'proof'.repeat(4000);
  await f.call('workspace.write_files', { id, revision, files: { [sampleFile]: source } });
  const value = 'fixture-coverage-secret-not-for-output';
  const global = await f.call('secrets.save', { name: 'COVERAGE_GLOBAL', value });
  const scoped = await f.call('secrets.save', { name: 'COVERAGE_SCOPE', appId: id, value });
  // Every chat lists every saved secret's metadata, never its value.
  const expectedSecrets = [global, scoped];
  let renamed = '';
  const byId = (a, b) => a.id.localeCompare(b.id);
  const samples = {
    'apps.list': [read('apps.list'), result => assert.ok(result.some(app => app.id === id))],
    'workspace.read': [read('workspace.read', { path: sampleFile }), result => assert.deepEqual(result, { path: sampleFile, content: source })],
    'workspace.rename_app': [{ toolId: 'workspace.rename_app', input: { name: '' } }, result => assert.equal(result.name, renamed)],
    'diagnostics.memory.get': [read('diagnostics.memory.get'), result => assert.deepEqual(result, snapshot)],
    'tool_gaps_list': [read('tool_gaps_list'), result => {
      assert.ok(Array.isArray(result.entries));
      assert.ok(!JSON.stringify(result).includes(value));
    }],
    'get_personal_cli_tools': [read('get_personal_cli_tools'), result => assert.deepEqual(result, { enabled: true })],
    'set_personal_cli_tools': [{ toolId: 'set_personal_cli_tools', input: { enabled: true } },
      result => assert.deepEqual(result, { enabled: true })],
    'observability.status': [read('observability.status'), result => {
      assert.equal(result.enabled, true);
      assert.equal(result.exportEnabled, false);
      assert.equal(result.canSendTestError, false);
      assert.equal(result.serviceName, 'jenzi');
      assert.equal(typeof result.capturing, 'boolean');
    }],
    'secrets.list': [read('secrets.list'), result => {
      assert.deepEqual([...result].sort(byId), [...expectedSecrets].sort(byId));
      assert.ok(!JSON.stringify(result).includes(value));
    }],
    'skills.list': [read('skills.list'), result => assert.deepEqual(result, [])],
    'agent_plugins.list': [read('agent_plugins.list'), result =>
      assert.ok(result.some(row => row.id === 'how-jenzi-works' && row.enabled))],
  };
  const sampled = new Set();
  const unreachable = [];
  for (const [name, app] of [['lobby', undefined], ['workspace', id], ['opted-in entries', id]]) {
    renamed = samples['workspace.rename_app'][0].input.name = 'Renamed by coverage in ' + name;
    if (name === 'opted-in entries') assert.equal((await f.request('workspace.backend_enable', { id })).ok, true);
    const start = assembled.length;
    const { results: [search, pause] } = await f.turn([query('diagnostics.memory.get'), direct('wait_for', { seconds: 0 })],
      app, { message: 'Use only the local app and do not browse.' });
    assert.ok(!search.isError && data(search).some(row => row.id === 'diagnostics.memory.get'));
    assert.ok(!pause.isError);
    assert.deepEqual(data(pause), { waitedSeconds: 0 });
    proveTool(t, 'search_tools', name);
    proveTool(t, 'wait_for', name);
    const descriptors = assembled.at(-1);
    assert.ok(assembled.length > start && descriptors?.length, 'No live run-scoped registry was observed');
    const hidden = descriptors.map(row => row.id).filter(isBrowserGate);
    const ids = descriptors.map(row => row.id).filter(id => !isBrowserGate(id)).sort();
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.includes('collections_entry_list'), name + ' lists the collection reader');
    assert.ok(ids.includes('apps.list'), name + ' lists the app reader');
    const roster = await f.probe('claude', 'Inspect the offline roster.', { appId: app });
    const mcp = Object.values(roster).flat().sort();
    catalog(name, ids, mcp, hidden, await f.call('agent_plugins.list', {}));
    for (const tool of ['search_tools', 'describe_tool', 'list_agents']) assert.ok(mcp.includes(tool), tool);
    // Jini's run helpers POST /api/runs, which the Jenzi bridge never mounts (daemon-http.ts).
    for (const tool of ['start_run', 'get_run', 'cancel_run']) {
      assert.ok(!mcp.includes(tool), 'Native roster advertises ' + tool + ', but the bridge serves no /api/runs route');
    }
    const { results: [agents] } = await f.turn([direct('list_agents', {})], app);
    if (agents.isError) unreachable.push({ scope: name, tool: 'list_agents', result: agents.content });
    else {
      const rows = data(agents).agents;
      const registered = AGENT_DEFS.map(({ id, name }) => ({ id, name }));
      assert.deepEqual(rows, registered);
      assert.ok(rows.some(({ id }) => id === 'hermes'));
      assert.ok(rows.some(({ id }) => id === 'opencode'));
      assert.ok(rows.every(row => Object.keys(row).sort().join() === 'id,name' && typeof row.name === 'string'),
        'list_agents must return only static Jini registration data');
      proveTool(t, 'list_agents', name);
    }
    assert.ok(!ids.some(tool => tool.startsWith('ainsep.browser_')) && !roster['jenzi-ainsep'], 'Ordinary runs hide conditional browser tools');
    const describe = [...ids, ...hidden].map(id => direct('describe_tool', { id }));
    // Workspace samples read or modify the selected app, so supply a target for those calls.
    const have = ids.filter(id => Object.hasOwn(samples, id) && (app || !id.startsWith('workspace.')));
    const prior = (await f.log()).length;
    const { results } = await f.turn([...describe, ...have.map(id => samples[id][0])], app, { message: 'Verify the admitted tools in this local fixture.' });
    for (const [index, id] of ids.entries()) {
      const result = results[index];
      assert.ok(!result.isError, 'Advertised tool is unreachable: ' + name + '/' + id + ' ' + JSON.stringify(result));
      const contract = data(result);
      assert.equal(contract.unavailableReason, undefined, name + '/' + id + ': ' + JSON.stringify(contract));
      assert.equal(contract.inputSchema?.type, 'object', name + '/' + id);
    }
    for (const [index, id] of hidden.entries()) {
      assert.equal(results[ids.length + index].isError, true, 'Internal bridge gate must not be model-visible: ' + id);
    }
    proveTool(t, 'describe_tool', name);
    for (const [index, id] of have.entries()) {
      const result = results[describe.length + index];
      assert.ok(!result.isError, 'Listed tool failed: ' + name + '/' + id + ' ' + JSON.stringify(result));
      const payload = data(result);
      samples[id][1](id === 'tool_gaps_list' && payload.status === undefined ? payload : toolOutput(result, id));
      sampled.add(id);
      if (!['workspace.rename_app', 'skills.list'].includes(id)) proveTool(t, id, name);
    }
    assert.equal((await f.call('apps.list', {})).find(app => app.id === id).name,
      app ? renamed : 'Tool proof');
    const receipts = (await f.log()).slice(prior);
    assert.ok(receipts.some(row => have.includes(row.toolId) && row.toolId !== 'tool_gaps_list' && row.wire === 'execute_readonly_delegated_tool'));
    proveTool(t, 'execute_readonly_delegated_tool', name);
    if (app) {
      assert.ok(receipts.some(row => row.toolId === 'workspace.rename_app' && row.wire === 'execute_delegated_tool'));
      proveTool(t, 'workspace.rename_app', name);
      proveTool(t, 'execute_delegated_tool', name);
      assert.ok(receipts.some(row => row.toolId === 'workspace.read' && row.readToolResultPages > 1),
        'Large returned source must be reassembled from real MCP pages');
      proveTool(t, 'read_tool_result', name);
    }
    t.diagnostic(name + ' unexecuted registry IDs: ' + ids.filter(id => !have.includes(id)).join(', '));
    t.diagnostic(name + ' unexecuted MCP IDs: ' + mcp.filter(id => !['search_tools', 'describe_tool', 'wait_for', 'list_agents', 'execute_readonly_delegated_tool', ...(app ? ['execute_delegated_tool', 'read_tool_result'] : [])].includes(id)).join(', '));
  }
  assert.deepEqual([...sampled].sort(), Object.keys(samples).sort(), 'Stale sample override');
  const beforeBrowser = assembled.length;
  const browserPrompt = 'Use the browser to inspect fixture tab 27.';
  await f.turn([query('screenshot tab')], id, { message: browserPrompt });
  const browserIds = [...new Set(assembled.slice(beforeBrowser).flatMap(rows => rows.map(row => row.id))
    .filter(id => id.startsWith('ainsep.')))].sort();
  assert.ok(browserIds.length, 'No run-local browser catalog observed');
  catalog('browser add-on', browserIds);
  const browserInputs = { 'ainsep.browser_snapshot': { tabId: 27 }, 'ainsep.browser_list_tabs': {} };
  const browserCases = browserIds.filter(id => Object.hasOwn(browserInputs, id));
  assert.deepEqual(browserCases, Object.keys(browserInputs).sort());
  const { results: browserEffects } = await f.turn(browserCases.map(id => read(id, browserInputs[id])), id, { message: browserPrompt });
  for (const [index, id] of browserCases.entries()) {
    assert.ok(!browserEffects[index].isError, 'Advertised browser tool is unreachable: ' + id);
    assert.match(JSON.stringify(browserEffects[index]), new RegExp('stub:' + id.slice('ainsep.'.length)));
    proveTool(t, id, 'browser add-on');
  }
  t.diagnostic('Browser fixture IDs without execution: ' + browserIds.filter(id => !browserCases.includes(id)).join(', '));
  t.diagnostic('Native capabilities without fixture effects: ' + Object.entries(launchOptions(false, 'claude').nativeCapabilities)
    .filter(([, allowed]) => allowed).map(([name]) => name).join(', '));
  await t.test('Advertised MCP tools accept schema-valid calls', () => {
    assert.deepEqual(unreachable, [], 'Advertised MCP tools are unreachable in their intended scopes');
  });
});

test('Known tool is buried in search; user request has no tool', timeout, async t => {
  const f = await profile(t);
  const { id } = await f.call('apps.create', { name: 'Search fixture', platform: 'linked' });
  const requests = [
    ['workspace.read', 'read the project source code'],
    ['workspace.rename_app', 'rename this app'],
    ['workspace.add_package', 'Add a Preview dependency to this Linked app'],
    ['shipping.connect', 'connect GitHub source control'],
    ['shipping.publish_plan', 'Publish this app at a public URL'],
  ];
  const { results } = await f.turn(requests.map(([, prompt]) => query(prompt)), id);
  for (const [i, [expected, prompt]] of requests.entries()) {
    const ranked = data(results[i]);
    assert.ok(Array.isArray(ranked));
    if (!ranked.slice(0, 3).some(row => row.id === expected)) {
      t.diagnostic('Known tool is buried in search: ' + JSON.stringify({ prompt, expected, topThree: ranked.slice(0, 3).map(row => row.id) }));
    }
  }
  for (const [prompt, reason] of [
    ['Open a PR with these changes', 'shipping.push only updates the saved default branch'],
  ]) {
    const { results: [result] } = await f.turn([query(prompt)], id);
    t.diagnostic('User request has no tool: ' + JSON.stringify({ prompt, reason, topThree: data(result).slice(0, 3).map(row => row.id) }));
  }
});

test('Hosted tools use the actual provider projection and execute without a native bridge', timeout, async t => {
  let tools, actual, listedApps, browserResult;
  const hosted = [];
  const memoryId = 'diagnostics.memory.get';
  const expected = [memoryId, 'apps.list', 'collections_entry_list', 'settings_set_value'];
  const f = await profile(t, { readMemorySnapshot: async () => snapshot, providerAdapters: {
    openai: noProvider, azure: noProvider, google: noProvider,
    async anthropic(required, options) {
      try {
        tools = options.tools;
        assert.deepEqual(tools.map(tool => tool.name).sort(), Object.values(META_TOOLS).sort());
        const hits = await options.executeTool({ id: 'find-memory', name: META_TOOLS.search, input: { query: memoryId } });
        assert.ok(JSON.parse(hits.content).some(row => row.id === memoryId));
        for (const id of expected) {
          const described = await options.executeTool({ id: 'describe-' + id, name: META_TOOLS.describe, input: { id } });
          assert.ok(!described.isError, JSON.stringify(described));
          const contract = JSON.parse(described.content);
          assert.equal(contract.callAs, 'gateway', id + ': ' + JSON.stringify(contract));
          if (id === memoryId) assert.equal(contract.inputSchema?.type, 'object');
          if (id === 'settings_set_value') assert.equal(contract.inputExample.key, 'mode', 'Redaction changed the public command example');
          hosted.push(id);
        }
        assert.deepEqual(options.getTools().map(tool => tool.name).sort(), Object.values(META_TOOLS).sort());
        assert.match(options.system, /For browser work, use search_tools/);
        assert.match(options.system, /terminal input, or direct filesystem access/);
        const browser = await options.executeTool({ id: 'find-browser', name: META_TOOLS.search, input: { query: 'ainsep.browser_snapshot' } });
        assert.ok(JSON.parse(browser.content).some(row => row.id === 'ainsep.browser_snapshot'));
        const switched = await options.executeTool({ id: 'switch-browser', name: META_TOOLS.execute,
          input: { toolId: 'ainsep.switch_browser', input: { browser: 'firefox' } } });
        assert.ok(!switched.isError, JSON.stringify(switched));
        browserResult = await options.executeTool({ id: 'read-browser', name: META_TOOLS.executeReadonly,
          input: { toolId: 'ainsep.browser_firefox_fixture', input: {} } });
        actual = await options.executeTool({ id: 'fixture-memory', name: META_TOOLS.executeReadonly, input: { toolId: memoryId, input: {} } });
        listedApps = await options.executeTool({ id: 'fixture-apps', name: META_TOOLS.executeReadonly, input: { toolId: 'apps.list', input: {} } });
        required.onEvent({ type: 'text_delta', delta: 'Fixture hosted reply' });
        return { stopReason: 'end_turn', toolTurns: 1 };
      } catch (error) {
        t.diagnostic(error.stack ?? String(error));
        throw error;
      }
    },
  } });
  await installBrowserFixture(f);
  const { id } = await f.call('apps.create', { name: 'Hosted coverage', platform: 'react' });
  const headers = { ...f.sessionHeaders(), origin: f.url, 'content-type': 'application/json' };
  const provider = { protocol: 'anthropic', providerId: 'anthropic', baseUrl: 'https://api.anthropic.com' };
  const saved = await fetch(f.url + '/api/ai-providers/credential', { method: 'PUT', headers,
    body: JSON.stringify({ ...provider, apiKey: 'sk-ant-fixture-offline' }) });
  assert.equal(saved.status, 200, await saved.text());
  const settings = f.url + '/api/ai-providers/settings';
  const previous = await (await fetch(settings, { headers })).json();
  const next = { ...previous, mode: 'byok', byok: { ...provider, model: 'fixture-model', apiKey: '' } };
  const config = await fetch(settings, { method: 'POST', headers, body: JSON.stringify({ next, previous }) });
  assert.equal(config.status, 200, await config.text());
  const before = (await f.log()).filter(row => row.args).length;
  const response = await f.request('agent.reply', { id, prompt: 'Read desktop memory with hosted execution.' },
    'text/event-stream', AbortSignal.timeout(15_000));
  const sse = await response.text();
  assert.match(sse, /^event: end$/m);
  assert.doesNotMatch(sse, /^event: error$/m);
  assert.equal((await f.log()).filter(row => row.args).length, before);
  assert.ok(browserResult && !browserResult.isError, JSON.stringify(browserResult));
  assert.match(JSON.stringify(browserResult.content), /stub:browser_firefox_fixture/);
  assert.ok(!actual.isError);
  const content = typeof actual.content === 'string' ? actual.content : actual.content[0].text;
  assert.deepEqual(JSON.parse(content), snapshot);
  proveTool(t, memoryId, 'hosted workspace');
  assert.ok(!listedApps.isError, JSON.stringify(listedApps));
  const appContent = typeof listedApps.content === 'string' ? listedApps.content : listedApps.content[0].text;
  assert.ok(JSON.parse(appContent).some(app => app.id === id));
  proveTool(t, 'apps.list', 'hosted workspace');
  assert.deepEqual(hosted, expected);
  catalog('hosted workspace', hosted, tools.map(row => row.name), [], await f.call('agent_plugins.list', {}));
  t.diagnostic('Hosted IDs without execution: ' + hosted.filter(id => id !== memoryId && id !== 'apps.list').join(', '));
});

test('Hosted results mask PII-like numbers unless the read keeps numeric diagnostics', async () => {
  const { runHostedTurn } = await import('@jenzi/ai-providers/server');
  const payload = { phone: 5551234567, count: 42 };
  const seen = [];
  await runHostedTurn({
    credential: { protocol: 'anthropic', apiKey: 'sk-ant-fixture-offline', baseUrl: 'https://api.anthropic.com', model, maxTokens: null },
    messages: [{ role: 'user', content: 'Read both records.' }], system: '', signal: AbortSignal.timeout(5_000), onEvent() {},
    tools: ['contacts_read', 'diagnostics_read'].map(id => ({ id, description: id, inputSchema: { type: 'object' } })),
    executeTool: async () => ({ content: JSON.stringify(payload) }),
    preserveNumericDiagnostic: call => call.name === 'diagnostics_read',
    adapters: { anthropic: async (required, options) => {
      for (const { name } of options.tools) {
        const { content } = await options.executeTool({ id: name, name, input: {} });
        seen.push(JSON.parse(typeof content === 'string' ? content : content[0].text));
      }
      return { stopReason: 'end_turn', toolTurns: 1 };
    } },
  });
  assert.deepEqual(seen, [{ phone: '[REDACTED:phone]', count: 42 }, payload], 'A PII-like number reached the provider');
});

test('lobby reads execution definitions and the independently selected mode without reading credentials', timeout, async t => {
  const f = await profile(t);
  const headers = { ...f.sessionHeaders(), origin: f.url };
  const settings = await fetch(f.url + '/api/ai-providers/settings', { headers });
  assert.ok(settings.ok);
  const { mode } = await settings.json();
  assert.equal(mode, 'local-cli');
  const input = { namespace: 'core.execution' };
  const { results } = await f.turn([read('settings_list_definitions', input), read('settings_get_effective', input)]);
  const [definitions, effective] = results.map(result => {
    assert.ok(!result.isError);
    const payload = data(result);
    const { data: rows } = payload.status === 'completed' ? payload.output : payload;
    assert.ok(Array.isArray(rows));
    assert.ok(!rows.some(({ key }) => key === 'byok.apiKey'));
    return rows;
  });
  assert.ok(definitions.every(row => row.namespace === input.namespace && !Object.hasOwn(row, 'value')));
  assert.equal(definitions.find(row => row.key === 'mode').agentWritable, true);
  assert.equal(effective.find(row => row.key === 'mode').value, mode);
  proveTool(t, 'settings_list_definitions', 'lobby');
  proveTool(t, 'settings_get_effective', 'lobby');
});
