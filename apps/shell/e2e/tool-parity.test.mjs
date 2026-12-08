import assert from 'node:assert/strict';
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
  const { parity, checkParity } = await import('../server/tool-parity.ts');
  const root = new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/', import.meta.url);
  const refs = new URL('references/', root);
  const guideText = (await Promise.all([readFile(new URL('SKILL.md', root), 'utf8'),
    ...(await readdir(refs)).map(file => readFile(new URL(file, refs), 'utf8'))])).join('\n');
  const global = engineToolCatalog(false).map(({ tool }) => tool);
  const workspace = engineToolCatalog(true).map(({ tool }) => tool);
  const catalog = [...global, ...workspace, 'tool_gaps_list']; // Jini's assistant host adds this in lobby chat.
  const pluginTools = ['plugins.list', 'plugins.install', 'plugins.enable', 'plugins.disable', 'plugins.remove',
    'agent_plugins.list', 'agent_plugins.install', 'agent_plugins.enable', 'agent_plugins.disable', 'agent_plugins.uninstall'];
  for (const tool of pluginTools) {
    assert.ok(global.includes(tool) && workspace.includes(tool), tool + ' must be available in both chat scopes');
    assert.equal(parity[tool]?.tool, tool);
  }
  assert.deepEqual(checkParity({ parity, catalog, guideText }), []);
});

test('the rendered Start phone control has an owner-only parity exemption', { timeout: 120_000 }, async t => {
  const { parity } = await import('../server/tool-parity.ts');
  const { call, page } = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const { id } = await call('apps.create', { name: 'Start control parity', platform: 'linked' });
  const tab = await page(workspacePhonePath(id));
  const start = tab.getByRole('button', { name: 'Start phone preview', exact: true });
  let receive;
  const invoked = new Promise(resolve => { receive = resolve; });
  await tab.route('**/api/tools/call', async route => {
    const operation = route.request().postDataJSON()?.tool;
    if (!operation?.startsWith('workspace.phone')) return route.continue();
    receive(operation);
    await route.abort(); // Capture the actual control operation without starting a LAN share.
  });
  await start.click();
  const operation = await invoked;
  assert.deepEqual(parity['workspace.phone_panel'], { tool: 'workspace.phone_qr' });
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
  await tab.getByPlaceholder('Message Jenzi…').waitFor();
  const other = await page('/apps', { waitUntil: 'commit' });
  for (const [id, destination, heading] of [
    ['skills', '/addons/skills', 'Skills'], ['integrations', '/addons/integrations', 'Integrations'],
  ]) {
    const { results } = await send(tab, [{ toolId: 'shell.open_page', input: { page: id } }], 'Open ' + heading + '.');
    toolOutput(results[0], 'shell.open_page');
    await tab.waitForURL(url + destination);
    await tab.getByRole('heading', { name: heading, exact: true }).waitFor();
    assert.equal(other.url(), url + '/apps');
  }
});

test('MCP parity maps anonymous Integrations controls in both chat scopes', async () => {
  const { parity, checkParity } = await import('../server/tool-parity.ts');
  const actions = {
    'external_mcp.open': { tool: 'shell.open_page' },
    'external_mcp.list': { tool: 'external_mcp_list' },
    'external_mcp.save': { tool: 'external_mcp_save' },
    'external_mcp.probe': { tool: 'external_mcp_probe_connection' },
    'external_mcp.admissions': { tool: 'external_mcp_get_admissions' },
    'external_mcp.set_access': { tool: 'external_mcp_save' },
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
