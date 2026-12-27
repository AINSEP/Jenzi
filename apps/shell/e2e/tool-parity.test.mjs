import assert from 'node:assert/strict';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { engineToolCatalog } from '../server/project-tools.ts';
import { workspacePhonePath } from '../src/shared/shell-pages.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';

test('the parity audit checks only the tool roster supplied by its caller', async () => {
  const { checkParity } = await import('../server/tool-parity.ts');
  const fixture = { parity: {}, guideText: '', catalog: [] };
  assert.deepEqual(checkParity(fixture), [], 'An unrelated host tool must not appear in a scoped parity audit.');
  assert.deepEqual(checkParity({ ...fixture, catalog: ['tool_gaps_list'] }), [{ kind: 'unguided-tool', tool: 'tool_gaps_list' }]);
});

test('an unmapped operation or unguided tool fails parity', async () => {
  const { parity, checkParity } = await import('../server/tool-parity.ts').catch(error => {
    if (error.code === 'ERR_MODULE_NOT_FOUND') assert.fail('The shell has no tool parity map or check');
    throw error;
  });
  const fixture = {
    parity: { 'apps.list': { tool: 'apps.list' }, 'apps.open': undefined },
    catalog: ['apps.list', 'workspace.read'],
    guideText: 'Use `apps.list`. Do not mistake `workspace.read_source` for the read tool.',
  };
  assert.deepEqual(checkParity(fixture), [
    { kind: 'unmapped-operation', operation: 'apps.open' },
    { kind: 'unguided-tool', tool: 'workspace.read' },
  ]);
  assert.deepEqual(checkParity({ ...fixture, catalog: [] }), [
    { kind: 'missing-tool', operation: 'apps.list', tool: 'apps.list' },
    { kind: 'unmapped-operation', operation: 'apps.open' },
  ]);
});

test('the live shell tool catalog and guide cover every mapped control', async () => {
  const { browserParity: parity, checkParity } = await import('../server/tool-parity.ts');
  const root = new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/', import.meta.url);
  const refs = new URL('references/', root);
  const guideText = (await Promise.all([readFile(new URL('SKILL.md', root), 'utf8'),
    ...(await readdir(refs)).map(file => readFile(new URL(file, refs), 'utf8'))])).join('\n');
  const global = engineToolCatalog(false).map(({ tool }) => tool);
  const workspace = engineToolCatalog(true).map(({ tool }) => tool);
  for (const tool of ['apps.list', 'workspace.read']) assert.ok(global.includes(tool) && workspace.includes(tool), tool);
  const catalog = [...global, ...workspace, 'tool_gaps_list']; // Jini's assistant host adds this in lobby chat.
  const pluginTools = ['plugins.list', 'plugins.install', 'plugins.enable', 'plugins.disable', 'plugins.remove',
    'agent_plugins.list', 'agent_plugins.install', 'agent_plugins.enable', 'agent_plugins.disable', 'agent_plugins.uninstall'];
  for (const tool of pluginTools) {
    assert.ok(global.includes(tool) && workspace.includes(tool), tool + ' must be available in both chat scopes');
    assert.equal(parity[tool]?.tool, tool);
  }
  assert.deepEqual(checkParity({ parity, catalog, guideText }), []);
});

test('assistant phone controls are workspace-scoped while the raw QR stream stays in the panel', { timeout: 120_000 }, async t => {
  const { parity } = await import('../server/tool-parity.ts');
  const { call, page, sessionHeaders } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const { id } = await call('apps.create', { name: 'Start control parity', platform: 'linked' });
  // The owner's Start button on the agent's phone landing. The sandbox has no Expo SDK, so the real
  // preview reply would keep Start disabled; this check pretends the SDK is installed. The cold approval
  // path has its own test. The stub is in place before the page loads, so no real reply can beat it.
  const tab = await page();
  let receive;
  const invoked = new Promise(resolve => { receive = resolve; });
  let previewsInFlight = 0;
  await tab.route('**/api/tools/call', async route => {
    const operation = route.request().postDataJSON()?.tool;
    if (operation === 'workspace.preview') {
      previewsInFlight++;
      const response = await route.fetch({ headers: { ...route.request().headers(), ...sessionHeaders() } });
      const { needsExpoSdk, ...view } = await response.json();
      await route.fulfill({ response, json: view });
      previewsInFlight--;
      return;
    }
    if (!operation?.startsWith('workspace.phone')) return route.fallback();
    await route.abort(); // Capture the actual control operation without starting a LAN share.
    receive(operation);
  });
  await tab.goto(new URL(workspacePhonePath(id), tab.url()).href);
  const start = tab.getByRole('button', { name: 'Start phone preview', exact: true });
  await start.click();
  const operation = await invoked;
  // A background Preview refresh may still be using the context when Start resolves.
  await tab.unrouteAll({ behavior: 'wait' });
  assert.equal(previewsInFlight, 0, 'Preview route still running when the phone fixture closes');
  assert.equal(operation, 'workspace.phone_preview');
  assert.deepEqual(parity['workspace.phone_panel'], { tool: 'workspace.phone_qr' });
  assert.deepEqual(parity['workspace.phone_control'], { tool: 'workspace.phone_control' });
  assert.ok(engineToolCatalog(true).some(({ tool }) => tool === 'workspace.phone_control'));
  assert.ok(![...engineToolCatalog(false), ...engineToolCatalog(true)].some(({ tool }) => tool === operation),
    `${operation} must not be a delegated tool`);
  assert.equal(parity[operation]?.exempt, 'owner-input', `${operation} is missing the owner-only parity exemption`);
});

test('Skills parity maps the owner controls and shell.open_page lands only in the calling window', { timeout: 120_000 }, async t => {
  const { parity, checkParity } = await import('../server/tool-parity.ts');
  const actions = {
    'skills.open': { tool: 'shell.open_page' },
    'skills.list': { tool: 'skills.list' },
    'skills.files': { tool: 'skills.files' },
    'skills.github_install': { tool: 'skills_install' },
    'skills.set_enabled': { tool: 'skills.set_enabled' },
    'skills.remove': { tool: 'skills.remove' },
  };
  for (const [operation, entry] of Object.entries(actions)) {
    assert.deepEqual(parity[operation], entry, operation + ' must have a live parity mapping');
  }
  assert.equal(parity['skills.choose_files']?.exempt, 'owner-input');
  for (const scope of [false, true]) {
    const catalog = engineToolCatalog(scope).map(({ tool }) => tool);
    for (const { tool } of Object.values(actions)) assert.ok(catalog.includes(tool), tool + ' is missing from discovery');
    const guides = new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/references/', import.meta.url);
    const guideText = await readFile(new URL(scope ? 'app-chat.json' : 'lobby.json', guides), 'utf8');
    assert.deepEqual(checkParity({ parity: actions, catalog: Object.values(actions).map(({ tool }) => tool), guideText }), []);
  }
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to the Skills scratch directory');
  const repoRoot = new URL('./fixtures/', import.meta.url).pathname;
  const { url, page, send } = await actionFixture(t, { scratchRoot, sandbox: true, selectFixtureModel: true, shellOptions: { repoRoot } });
  const tab = await page('/agent-chat', { waitUntil: 'commit' });
  await tab.locator('textarea.jini-composer-input').waitFor();
  const other = await page('/apps', { waitUntil: 'commit' });
  for (const [id, destination, heading] of [
    ['skills', '/addons/skills', 'Skills'], ['connectors', '/addons/connectors', 'Connectors'],
    ['integrations', '/addons/integrations', 'Integrations'],
  ]) {
    const { results } = await send(tab, [{ toolId: 'shell.open_page', input: { page: id } }], 'Open ' + heading + '.');
    toolOutput(results[0], 'shell.open_page');
    await tab.waitForURL(url + destination);
    await tab.getByRole('heading', { name: heading, exact: true }).waitFor();
    assert.equal(other.url(), url + '/apps');
    proveTool(t, 'shell.open_page', 'lobby');
  }
});

test('MCP parity maps Integrations controls in both chat scopes', async () => {
  const { parity, checkParity } = await import('../server/tool-parity.ts');
  const actions = {
    'external_mcp.open': { tool: 'shell.open_page' },
    'external_mcp.list': { tool: 'external_mcp_list' },
    'external_mcp.save': { tool: 'external_mcp_save' },
    'external_mcp.probe': { tool: 'external_mcp_probe_connection' },
    'external_mcp.admissions': { tool: 'external_mcp_get_admissions' },
    'external_mcp.set_access': { tool: 'external_mcp_save' },
    'external_mcp.sign_in': { tool: 'external_mcp_oauth_connect' },
    'external_mcp.remove': { tool: 'external_mcp_delete' },
  };
  for (const [operation, entry] of Object.entries(actions)) {
    assert.deepEqual(parity[operation], entry, operation + ' must have a live parity mapping');
  }
  const guides = new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/references/', import.meta.url);
  for (const scope of [false, true]) {
    const catalog = engineToolCatalog(scope).map(({ tool }) => tool);
    for (const { tool } of Object.values(actions)) assert.ok(catalog.includes(tool), tool + ' is missing from discovery');
    const guideText = await readFile(new URL(scope ? 'app-chat.json' : 'lobby.json', guides), 'utf8');
    assert.deepEqual(checkParity({ parity: actions, catalog: Object.values(actions).map(({ tool }) => tool), guideText }), []);
  }
});

test('desktop Memory maps to exactly one live read tool', { timeout: 45_000 }, async t => {
  const { parity, checkParity } = await import('../server/tool-parity.ts');
  const tool = 'diagnostics.memory.get';
  assert.deepEqual(parity['observability.memory'], { tool }, 'Desktop Memory has no parity entry');
  for (const workspace of [false, true]) {
    assert.ok(!engineToolCatalog(workspace).some(entry => entry.tool === tool));
    const entries = engineToolCatalog(workspace, false, true).filter(entry => entry.tool === tool);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].capability.risk, 'read');
    assert.deepEqual(entries[0].capability.inputSchema, { type: 'object', properties: {}, additionalProperties: false });
    const file = workspace ? 'app-chat.json' : 'lobby.json';
    const guideText = await readFile(new URL(`../server/guides/how-jenzi-works/skills/how-jenzi-works/references/${file}`, import.meta.url), 'utf8');
    assert.deepEqual(checkParity({ parity: { 'observability.memory': parity['observability.memory'] }, catalog: [tool], guideText }), []);
  }
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT for desktop parity');
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions: {
    async readMemorySnapshot() { assert.fail('Discovering the memory tool must not sample the desktop'); },
  } });
  const page = await fixture.page('/apps');
  await page.getByRole('link', { name: 'Apps', exact: true }).first().waitFor();
  const { results: [result] } = await fixture.turn([{ toolId: 'search_tools', input: { query: tool } }],
    undefined, { message: 'Inspect the desktop shell tool roster.' });
  assert.ok(!result.isError, JSON.stringify(result));
  const hits = JSON.parse(result.content.find(block => block.type === 'text').text);
  assert.equal(hits.filter(hit => hit.id === tool).length, 1);
});

test('plain plugin and publishing questions surface the matching Jenzi tools', { timeout: 90_000 }, async t => {
  const fixture = await actionFixture(t, { sandbox: true });
  const { id } = await fixture.call('apps.create', { name: 'Tool discovery fixture', platform: 'react' });
  const queries = [
    { query: 'turn off the plugin', expected: ['plugins.disable', 'agent_plugins.disable'] },
    { query: "why isn't my site updating when I publish", expected: ['shipping.publish_status'] },
  ];
  const { results } = await fixture.turn(queries.map(({ query }) => ({ toolId: 'search_tools', input: { query } })), id);
  for (const [index, { query, expected }] of queries.entries()) {
    const result = results[index];
    assert.ok(!result.isError, JSON.stringify(result));
    const hits = JSON.parse(result.content.find(block => block.type === 'text').text);
    const top = hits.slice(0, 3).map(hit => hit.id);
    assert.ok(top.some(id => expected.includes(id)), query + ' returned ' + JSON.stringify(hits.map(hit => hit.id)));
  }
});
