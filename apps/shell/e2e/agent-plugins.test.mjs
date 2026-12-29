import { answerApproval, approvalCard } from './fixtures/chat-approval.mjs';
import assert from 'node:assert/strict';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import test from 'node:test';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { openPluginsApp } from './plugins-app.mjs';
import { browserTab } from './browser-tab.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { pluginArchive } from './fixtures/agent-plugins/archive.mjs';
const face = fileURLToPath(new URL('./fixtures/agent-plugins/linked/', import.meta.url));
const target = 'probe-face';
const linked = 'This is both an agent plugin and a regular plugin. It can only be turned on in the Plugins page.';
const navigation = { waitUntil: 'commit' };

test('publishing guidance reaches the app chat as read-only skills without contacting a provider', { timeout: 120_000 }, async t => {
  const app = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true,
    shellOptions: { shippingTransport: { http: { send: () => assert.fail('Guide lookup contacted a provider') } } } });
  const { id } = await app.call('apps.create', { platform: 'react', name: 'Publishing guidance' });
  const github = 'agent_plugin_github';
  const pages = 'agent_plugin_cloudflare_pages';
  const steps = [[github, 'github'], [github, 'push-code'], [github, 'github-pages'], [pages, 'cloudflare-pages']]
    .map(([toolId, skill]) => ({ toolId, input: { skill }, read: true }));
  const { results } = await app.turn(steps, id);
  const [router, push, site, cloudflare] = results.map((result, index) => {
    const loaded = toolOutput(result, steps[index].toolId);
    assert.equal(loaded.skillName, steps[index].input.skill);
    return loaded.guidance;
  });
  assert.match(router, /push-code[\s\S]*github-pages/);
  assert.match(push, /GITHUB_TOKEN[\s\S]*shipping\.push_plan[\s\S]*approval/);
  assert.match(site, /GITHUB_PAGES_TOKEN[\s\S]*shipping\.publish_status[\s\S]*live=true/);
  assert.match(cloudflare, /CLOUDFLARE_API_TOKEN[\s\S]*cloudflare-pages[\s\S]*writable=false/);
  proveTool(t, github, 'workspace');
  proveTool(t, pages, 'workspace');
});

test('one app can switch off a plugin without changing a sibling app', { timeout: 90_000 }, async t => {
  const app = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true });
  const { id } = await app.call('apps.create', { name: 'Scoped plugin app' });
  const { id: sibling } = await app.call('apps.create', { name: 'Sibling plugin app' });
  const plugin = 'react';
  const guide = { toolId: 'agent_plugin_react', input: { skill: 'react' }, read: true };
  const disabled = { toolId: 'agent_plugins.disable', input: { id: plugin, appId: id } };
  const readSwitch = async appId => (await app.call('agent_plugins.list', { appId })).find(row => row.id === plugin);
  assert.equal((await readSwitch(id)).enabledInApp, true);
  const { results: [changed, stale] } = await app.turn([disabled, guide], id);
  assert.equal(toolOutput(changed, disabled.toolId).enabledInApp, false);
  assert.ok(stale.isError, 'An already-listed tool must respect the live switch');
  assert.equal((await readSwitch(id)).enabled, true, 'The workspace enablement stays on');
  assert.equal((await readSwitch(sibling)).enabledInApp, true);
  assert.equal(toolOutput((await app.turn([guide], sibling)).results[0], guide.toolId).skillName, 'react');

  const tab = await browserTab(app, '/app-admin?app=' + id + '&section=settings');
  const toggle = tab.getByRole('region', { name: 'Agent plugins' }).getByRole('switch', { name: 'React', exact: true });
  await toggle.and(tab.getByRole('switch', { checked: false })).waitFor();
  await toggle.click();
  await toggle.and(tab.getByRole('switch', { checked: true })).waitFor();
  assert.equal((await readSwitch(id)).enabledInApp, true);
});

test('the in-app agent reads contained installed skills independently of activation', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot, 'Set the repo-local scratch root');
  const repoRoot = join(scratchRoot, 'plugin-checkout');
  await mkdir(repoRoot, { recursive: true });
  const app = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { repoRoot } });
  const id = 'zip-demo';
  await app.call('agent_plugins.install', { zipBase64: (await pluginArchive(id, { reference: true })).toString('base64') });
  const tab = await app.page('/agent-plugins', navigation);
  const row = tab.getByRole('listitem', { name: 'Zip Demo', exact: true });
  await row.getByRole('switch', { checked: true }).waitFor();

  const toolId = 'agent_plugins.read_skill';
  const readSkill = (skill, file) => ({ toolId, input: { id, skill, ...(file === undefined ? {} : { file }) }, read: true });
  const { results: [read, missing, escaped, reference, inventory, bundled] } = await app.turn([
    readSkill(id), readSkill('not-declared'), readSkill(id, '../../plugin.json'), readSkill(id, 'references/example.md'),
    { toolId: 'agent_plugins.list', input: {}, read: true },
    { toolId, input: { id: 'how-jenzi-works' }, read: true },
  ], undefined, { message: 'Read the installed Zip Demo skill and check that undeclared skills and files are refused.' });
  const loaded = toolOutput(read, toolId);
  assert.equal(loaded.skillName, id);
  assert.match(loaded.guidance, /# Test skill/);
  assert.deepEqual(loaded.files, ['references/example.md']);
  assert.equal(toolOutput(reference, toolId).guidance, '# Supporting example\n');
  assert.deepEqual(await app.call(toolId, { id }), loaded);
  assert.ok(toolOutput(inventory, 'agent_plugins.list').some(plugin => plugin.id === id && plugin.enabled && plugin.skills.includes(id)));
  assert.ok(missing.isError, 'An unknown skill must not fall back');
  assert.ok(escaped.isError, 'The plugin manifest must not be read as skill guidance');
  assert.equal(toolOutput(bundled, toolId).skillName, 'how-jenzi-works');
  const fileTool = 'agent_plugins.read_file';
  const pluginFile = file => ({ toolId: fileTool, input: { id, file }, read: true });
  const { results: [manifest, outside] } = await app.turn([pluginFile('plugin.json'), pluginFile('../../plugin.json')],
    undefined, { message: 'Read the manifest of the installed Zip Demo plugin.' });
  assert.match(toolOutput(manifest, fileTool).content, /zip-demo/);
  assert.ok(outside.isError, 'A path outside the package must be refused');
  proveTool(t, fileTool, 'lobby');

  await row.getByRole('switch', { checked: true }).click();
  await row.getByRole('switch', { checked: false }).waitFor();
  const disabled = (await app.turn([readSkill(id)])).results[0];
  assert.deepEqual(toolOutput(disabled, toolId), loaded);
  proveTool(t, toolId, 'lobby');
});

test('the Agent plugins page lists all seven pinned Jini plugins', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot, 'Set the repo-local screenshot scratch root');
  const app = await actionFixture(t, { scratchRoot, sandbox: true });
  const tab = await app.page('/agent-plugins', navigation);
  const enabled = ['Software Engineering', 'React', 'Expo and React Native', 'Database Engineering', 'Operations', 'AI Engineering', 'Design Taste'];
  await tab.getByRole('heading', { name: 'Agent plugins', exact: true }).waitFor();
  await tab.getByRole('listitem', { name: 'How Jenzi works', exact: true }).waitFor();
  for (const name of enabled) {
    const row = tab.getByRole('listitem', { name, exact: true });
    assert.equal(await row.count(), 1, `${name} must be listed`);
    assert.equal(await row.getByRole('switch').getAttribute('aria-checked'), 'true', name);
  }
  await tab.evaluate(() => document.fonts.ready.then(() => {}));
  await tab.screenshot({ path: join(scratchRoot, 'agent-plugins.png'), fullPage: true, animations: 'disabled' });

  const design = tab.getByRole('listitem', { name: 'Design Taste', exact: true });
  await design.getByRole('switch', { checked: true }).click();
  await design.getByRole('switch', { checked: false }).waitFor();
  await app.restartShell();
  const installed = await app.call('agent_plugins.list', {});
  assert.equal(installed.find(row => row.id === 'design-taste')?.enabled, false, 'The owner’s choice survives boot seeding');
});

test('polish 2: Design Taste hot-registers and revokes without a restart', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot);
  const repoRoot = join(scratchRoot, 'plugin-checkout');
  await mkdir(repoRoot, { recursive: true });
  const app = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { repoRoot } });
  const tab = await app.page('/agent-plugins', navigation);
  const design = tab.getByRole('listitem', { name: 'Design Taste', exact: true });
  const toolId = 'agent_plugin_design_taste';
  const search = { toolId: 'search_tools', input: { query: toolId }, read: true };
  const read = { toolId, input: { skill: 'design-taste' }, read: true };
  const findsDesign = result => {
    assert.ok(!result.isError, JSON.stringify(result));
    const matches = JSON.parse(result.content.find(block => block.type === 'text').text);
    return Array.isArray(matches) && matches.some(hit => hit.id === toolId);
  };
  const screenshot = () => tab.screenshot({ path: join(scratchRoot, 'shots', `design-taste-${process.env.JENZI_POLISH_PHASE}.png`), fullPage: true });
  await design.getByRole('switch', { checked: true }).click();
  await design.getByRole('switch', { checked: false }).waitFor();
  assert.equal(findsDesign((await app.turn([search])).results[0]), false);
  await design.getByRole('switch', { checked: false }).click();
  await design.getByRole('switch', { checked: true }).waitFor();
  await screenshot();
  const { results: [found, guidance] } = await app.turn([search, read]);
  assert.ok(findsDesign(found),
    'The assistant still cannot discover Design Taste after enabling it without a restart');
  assert.equal(toolOutput(guidance, toolId).skillName, 'design-taste');
  await design.getByRole('switch', { checked: true }).click();
  await design.getByRole('switch', { checked: false }).waitFor();
  const { results: [hidden, refused] } = await app.turn([search, read]);
  assert.equal(findsDesign(hidden), false);
  assert.ok(refused.isError, 'Disabled Design Taste guidance must not execute');
});

test('polish 2: normal startup never seeds the Probe face fixture', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot);
  const app = await actionFixture(t, { scratchRoot, sandbox: true });
  const tab = await app.page('/agent-plugins', navigation);
  await tab.getByRole('listitem', { name: 'How Jenzi works', exact: true }).waitFor();
  await tab.screenshot({ path: join(scratchRoot, 'shots', `probe-normal-${process.env.JENZI_POLISH_PHASE}.png`), fullPage: true });
  assert.equal(await tab.getByRole('listitem', { name: 'Probe face', exact: true }).count(), 0);
  assert.ok(!(await app.call('agent_plugins.list', {})).some(row => row.id === target));
});

test('installed Agent plugin rows align the eye, hide unavailable uninstall and use a neutral linked lock', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t, { outsideRepoAgent: false });
  await app.call('plugins.install', { path: app.folder });
  await app.call('plugins.enable', { id: 'probe-widget' });
  await app.call('agent_plugins.install', { path: face });
  await app.call('agent_plugins.install', { zipBase64: (await pluginArchive('zip-demo')).toString('base64') });
  const tab = await app.page('/agent-plugins', navigation);
  const rows = tab.getByRole('listitem').filter({ has: tab.getByRole('button', { name: /^Inspect package files/ }) });
  const faceRow = tab.getByRole('listitem', { name: 'Probe face' });
  const lock = faceRow.getByRole('button', { name: linked });
  await lock.waitFor({ timeout: 12_000 });
  await rows.filter({ has: tab.getByRole('button', { name: /Inspect package files.*Zip Demo/ }) }).waitFor();
  assert.ok(await rows.count() >= 3, 'Include linked, standalone and bundled rows');
  assert.equal(await tab.getByRole('button', { name: /^Uninstall/ }).count(), 0);
  await t.test('every inspection button shares the same x position down the list', async () => {
    const positions = await Promise.all((await rows.all()).map(async row => {
      const box = await row.getByRole('button', { name: /^Inspect package files/ }).boundingBox();
      assert.ok(box, 'Every row must offer inspection');
      return box.x;
    }));
    assert.ok(Math.max(...positions) - Math.min(...positions) < 1, `Inspection x positions differ: ${positions.join(', ')}`);
  });
  await t.test('the linked lock uses muted, not danger, ink', async () => {
    const colors = await lock.evaluate(button => {
      const ink = getComputedStyle(button.querySelector('svg')).color;
      const swatch = button.appendChild(document.createElement('span'));
      swatch.style.color = 'var(--danger)';
      const danger = getComputedStyle(swatch).color;
      swatch.style.color = 'var(--muted)';
      const muted = getComputedStyle(swatch).color;
      swatch.remove();
      return { ink, danger, muted };
    });
    assert.notEqual(colors.ink, colors.danger, 'Linked lock uses the danger color');
    assert.equal(colors.ink, colors.muted);
  });
});

test('the Plugins and Agent plugins tabs stay in the address across a reload', { timeout: 110_000 }, async t => {
  const app = await openPluginsApp(t, { outsideRepoAgent: false });
  const tab = await browserTab(app, '/plugins', navigation);
  const selected = name => tab.getByRole('tab', { name, exact: true, selected: true });
  for (const path of ['/plugins', '/agent-plugins']) {
    await tab.goto(new URL(path, tab.url()).href);
    await tab.getByRole('tab', { name: 'Add a plugin', exact: true }).click();
    await tab.waitForURL('**' + path + '?tab=add');
    await tab.reload();
    await selected('Add a plugin').waitFor();
    await tab.goto(new URL(path + '?tab=nonsense', tab.url()).href);
    await selected('Installed').waitFor();
    await tab.goto(new URL(path + '?plugin=kept', tab.url()).href);
    await tab.getByRole('tab', { name: 'Add a plugin', exact: true }).click();
    await tab.waitForURL('**' + path + '?plugin=kept&tab=add');
  }
});

test('a browser owner reviews a selected HTML plugin folder, can cancel, then installs the validated copy enabled', { timeout: 110_000 }, async t => {
  const app = await openPluginsApp(t, { outsideRepoAgent: false });
  const tab = await browserTab(app, '/plugins', navigation);
  await tab.getByText('Add a plugin', { exact: true }).click();
  const uploads = [];
  const privateMarker = 'fixture-ignored-private-data';
  await writeFile(join(app.folder, '.env'), privateMarker);
  await writeFile(join(app.folder, 'owner-notes.txt'), privateMarker);
  tab.on('request', request => {
    if (!request.url().endsWith('/api/tools/call') || request.method() !== 'POST') return;
    const { tool, input } = request.postDataJSON();
    if (tool !== 'plugins.install') return;
    const payload = JSON.stringify(input);
    uploads.push({ path: Object.hasOwn(input, 'path') || payload.includes(app.folder), private: payload.includes(privateMarker)
      || payload.includes('owner-notes.txt') || payload.includes('.env') });
  });
  const input = tab.getByLabel('Upload plugin folder', { exact: true });
  await input.waitFor({ state: 'attached', timeout: 8000 });
  const listing = async () => (await app.call('plugins.list', {})).plugins;
  const dialog = tab.getByRole('alertdialog', { name: /install.*probe widget/i });
  await input.setInputFiles(app.folder);
  await dialog.waitFor();
  assert.deepEqual(uploads, []);
  assert.deepEqual(await listing(), []);
  await dialog.getByRole('button', { name: /^Cancel/ }).click();
  assert.deepEqual(uploads, []);
  assert.deepEqual(await listing(), []);
  const invalid = join(app.scratch, 'missing-declared-file');
  await mkdir(invalid);
  await writeFile(join(invalid, 'jenzi.plugin.json'), await readFile(join(app.folder, 'jenzi.plugin.json')));
  await input.setInputFiles(invalid);
  await tab.getByRole('alert').filter({ hasText: /missing|required|not found/i }).waitFor();
  assert.deepEqual(await listing(), []);
  await input.setInputFiles(app.folder);
  await dialog.getByRole('button', { name: /^Install/ }).click();
  await tab.getByRole('button', { name: /Inspect.*Probe widget/ }).waitFor();
  assert.deepEqual(uploads, [{ path: false, private: false }]);
  assert.deepEqual((await listing()).map(plugin => [plugin.id, plugin.enabled]), [['probe-widget', true]]);
  await tab.reload({ waitUntil: 'commit' });
  const scriptResponse = file => tab.waitForResponse(response => {
    const url = new URL(response.url());
    return url.origin === app.url && url.pathname.startsWith('/api/plugin-assets/') && url.pathname.endsWith('/ui/' + file);
  });
  const script = scriptResponse('app.js');
  await tab.getByRole('button', { name: /Inspect.*Probe widget/ }).click();
  const frame = tab.locator('iframe[title="Probe"]');
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(await frame.getAttribute('referrerpolicy'), 'no-referrer');
  const response = await script;
  const headers = await response.request().allHeaders();
  assert.equal(headers.origin, 'null');
  assert.ok(!headers.cookie && !headers.authorization && !headers['x-jenzi-session'] && !headers.referer);
  assert.equal(response.status(), 200, 'The locked shell must serve the declared module to its opaque frame');
  assert.equal(response.headers()['referrer-policy'], 'no-referrer');
  const output = tab.frameLocator('iframe[title="Probe"]').locator('#probe');
  await output.filter({ hasText: /undeclared/ }).waitFor();
  assert.deepEqual(JSON.parse(await output.innerText()), { ping: 'pong', undeclared: 'action-undeclared' });
  const opaque = { origin: 'null', 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'script' };
  const replay = async (url, headers = opaque) => (await fetch(url, { headers })).status;
  assert.equal(await replay(app.url + '/api/plugin-assets/probe-widget/main/ui/app.js'), 403);
  assert.equal(await replay(response.url(), { ...opaque, origin: 'https://foreign.invalid' }), 403);
  assert.equal(await replay(response.url().replace('/ui/app.js', '/ui/undeclared.js')), 403);
  assert.equal(await replay(response.url().replace('/ui/app.js', '/ui/index.html')), 403);
  await app.call('plugins.disable', { id: 'probe-widget' });
  await app.call('plugins.enable', { id: 'probe-widget' });
  assert.equal(await replay(response.url()), 403, 'Disabling revokes the old frame even if enabled again');
});

test('both Plugins tab strips sit one content inset above their first text', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t, { outsideRepoAgent: false });
  for (const [route, name, text] of [
    ['/plugins', 'Plugin sections', /^No plugins installed yet\.$/],
    ['/agent-plugins', 'Agent plugin sections', /^Agent plugins package skills\./],
  ]) {
    await t.test(route, async () => {
      const tab = await app.page(route, navigation);
      const first = tab.getByRole('tabpanel').getByText(text);
      await first.waitFor({ timeout: 12_000 });
      await tab.evaluate(() => document.fonts.ready.then(() => {}));
      const tabs = await tab.getByRole('tablist', { name }).boundingBox();
      const paragraph = await first.boundingBox();
      assert.ok(tabs && paragraph);
      const gap = paragraph.y - (tabs.y + tabs.height);
      assert.ok(gap >= 0 && gap <= 24, `${route}: expected one tab content inset (at most 24px), got ${gap}px`);
    });
  }
});

test('regular plugin activation survives restart in the Jini SQLite table', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t, { outsideRepoAgent: false });
  await app.call('plugins.install', { path: app.folder });
  await app.call('plugins.enable', { id: 'probe-widget' });
  await app.restartShell();
  const { plugins } = await app.call('plugins.list', {});
  assert.equal(plugins.find(plugin => plugin.id === 'probe-widget')?.enabled, true);
  const root = join(app.profile, 'plugins');
  const entries = await readdir(root);
  assert.ok(!entries.includes('registry.json'), 'Regular plugin writes still use registry.json');
  const db = new DatabaseSync(join(root, 'activations.sqlite'), { readOnly: true });
  try {
    const row = db.prepare('SELECT enabled FROM plugin_activations WHERE plugin_id = ?').get('probe-widget');
    assert.equal(row?.enabled, 1, 'Jini SQLite must record the enabled plugin');
  } finally { db.close(); }
});

test('the regular switch mirrors the agent face and its lock focuses the regular plugin', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t);
  await app.call('plugins.install', { path: app.folder });
  await app.call('plugins.disable', { id: 'probe-widget' });
  await app.call('agent_plugins.install', { path: face });
  const row = async () => (await app.call('agent_plugins.list', {})).find(row => row.id === target);
  assert.equal((await row()).enabled, false);
  await app.call('plugins.enable', { id: 'probe-widget' });
  const enabled = await row();
  assert.equal(enabled.enabled, true, 'The regular toggle returned before the face followed it');
  assert.equal(enabled.providerPlugin, 'probe-widget');
  assert.ok(enabled.archiveDigest && enabled.files.includes('skills/probe/SKILL.md'));
  assert.deepEqual(enabled.skillDetails, [{ name: 'probe', summary: 'Check the local probe widget.' }]);
  const tab = await app.page('/agent-plugins', navigation);
  const faceRow = tab.getByRole('listitem', { name: 'Probe face' });
  try { await faceRow.waitFor({ timeout: 12_000 }); }
  catch (error) {
    t.diagnostic(await tab.locator('main').innerText({ timeout: 2000 }).catch(() => '<no main>'));
    throw error;
  }
  assert.equal(await faceRow.getByRole('switch').count(), 0);
  assert.equal(await faceRow.getByText('Enabled', { exact: true }).count(), 1);
  await faceRow.getByRole('button', { name: linked }).click();
  await tab.waitForURL(app.url + '/plugins?plugin=probe-widget');
  const focused = tab.locator('.jini-plugin-row[data-focused="true"]');
  await focused.getByRole('button', { name: /^Probe widget\b/ }).waitFor({ timeout: 12_000 });
  assert.equal(await focused.evaluate(row => row.contains(document.activeElement)), true);
  await tab.getByRole('button', { name: 'Go back', exact: true }).click();
  await tab.waitForURL(app.url + '/agent-plugins');
  // The face and its regular plugin share one switch, so the assistant can use either tool.
  const regularOn = async () => (await app.call('plugins.list', {})).plugins.find(plugin => plugin.id === 'probe-widget')?.enabled;
  await app.call('agent_plugins.disable', { id: target });
  assert.equal((await row()).enabled, false);
  assert.equal(await regularOn(), false, 'Switching the face off must switch the regular plugin off');
  await app.call('agent_plugins.enable', { id: target });
  assert.equal((await row()).enabled, true);
  assert.equal(await regularOn(), true, 'Switching the face on must switch the regular plugin on');
  await app.call('plugins.disable', { id: 'probe-widget' });
  assert.equal((await row()).enabled, false);
});

test('Agent plugins install refuses unsupported schemas without publishing', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t);
  const bad = join(dirname(app.profile), 'bad-schema');
  await mkdir(bad);
  const manifest = JSON.parse(await readFile(join(face, 'plugin.json'), 'utf8'));
  await writeFile(join(bad, 'plugin.json'), JSON.stringify({ ...manifest, $schema: manifest.$schema.replace('1.0.0', '2.0.0') }));
  const wrongSchema = await app.request('agent_plugins.install', { path: bad });
  assert.equal((await wrongSchema.json()).code, 'AGENT_PLUGIN_INVALID_MANIFEST', 'A different Agent Plugins schema version must be rejected');
  assert.ok(!(await app.call('agent_plugins.list', {})).some(row => row.id === target));
});

test('Agent plugins installs a ZIP upload larger than 512,000 bytes', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t);
  const zip = await pluginArchive('roomy-plugin', { padding: 600_000 });
  assert.ok(zip.length > 512_000);
  const response = await app.request('agent_plugins.install', { zipBase64: zip.toString('base64') });
  assert.equal(response.status, 200, await response.clone().text());
  assert.ok((await app.call('agent_plugins.list', {})).some(row => row.id === 'roomy-plugin'));
});

test('the dock can land on Agent plugins and list them through the shared dispatcher', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t);
  const tab = await app.page('/', navigation);
  const steps = [
    { toolId: 'agent_plugins.list', input: {}, read: true },
    { toolId: 'shell.open_page', input: { page: 'agent-plugins' } },
  ];
  const { results } = await app.send(tab, steps);
  const list = results[0];
  assert.ok(list.structuredContent || list.content.some(block => block.type === 'text' && block.text.startsWith('{')),
    'The fixture agent must read the saved MCP result pages before using the plugin list.');
  const expected = (await app.call('agent_plugins.list', {})).map(row => row.id).sort();
  assert.deepEqual(toolOutput(list, steps[0].toolId).map(row => row.id).sort(), expected);
  assert.equal(toolOutput(results[1], steps[1].toolId).route, '/agent-plugins');
  await tab.waitForURL(app.url + '/agent-plugins');
  await tab.getByRole('heading', { name: 'Agent plugins', exact: true }).waitFor();
});

test('Agent plugins refuses an oversized local ZIP before installing it', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t);
  const path = join(dirname(app.profile), 'large.zip');
  await writeFile(path, await pluginArchive('large-plugin', { large: true }));
  const response = await app.request('agent_plugins.install', { path });
  const body = await response.json();
  assert.equal(body.code, 'AGENT_PLUGIN_TOO_LARGE', JSON.stringify(body));
  assert.ok(!(await app.call('agent_plugins.list', {})).some(row => row.id === 'large-plugin'));
});

test('Agent plugins installs a ZIP, rejects unsafe archives and requires approval for AI uninstall', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t);
  for (const [id, kind] of [['escape-demo', 'escape'], ['link-demo', 'symlink']]) {
    const bytes = await pluginArchive(id, { [kind]: true });
    const response = await app.request('agent_plugins.install', { zipBase64: bytes.toString('base64') });
    assert.equal((await response.json()).code, 'AGENT_PLUGIN_UNSAFE_ARCHIVE');
    assert.ok(!(await app.call('agent_plugins.list', {})).some(row => row.id === id));
  }
  const id = 'zip-demo';
  const bytes = await pluginArchive(id);
  const rows = await app.call('agent_plugins.install', { zipBase64: bytes.toString('base64') });
  assert.equal(rows.find(row => row.id === id)?.enabled, true);
  assert.equal((await app.call('agent_plugins.enable', { id })).enabled, true);
  const tab = await app.page('/agent-plugins', navigation);
  const row = tab.getByRole('listitem', { name: 'Zip Demo' });
  try { await row.waitFor({ timeout: 12_000 }); }
  catch (error) {
    t.diagnostic(await tab.locator('main').innerText({ timeout: 2000 }).catch(() => '<no main>'));
    throw error;
  }
  await row.getByRole('button', { name: /^Inspect package files/ }).click();
  const files = tab.getByRole('dialog', { name: /Package files/ });
  await files.waitFor();
  assert.equal(await files.getByRole('button', { name: /Uninstall/ }).count(), 0);
  const tree = files.getByRole('tree', { name: 'Package files' });
  assert.ok(await tree.evaluate(node => node.classList.contains('jini-ui-file-tree')));
  const folder = tree.getByRole('treeitem', { name: 'skills', exact: true });
  await folder.focus();
  await folder.press('ArrowRight');
  const nested = tree.getByRole('treeitem', { name: id, exact: true });
  await nested.focus();
  await nested.press('ArrowRight');
  const skill = tree.getByRole('treeitem', { name: 'SKILL.md', exact: true });
  const path = `skills/${id}/SKILL.md`;
  await skill.waitFor();
  assert.equal(await skill.getAttribute('data-tree-path'), path);
  assert.equal(await skill.getAttribute('title'), path);
  assert.equal(await skill.getAttribute('aria-level'), '3');
  await skill.focus();
  await skill.press('Enter');
  const body = files.locator('.jini-agent-plugin-source-content');
  await body.getByRole('heading').filter({ hasText: path }).waitFor();
  await body.getByText(/A local test skill|Test skill/).first().waitFor();
  await body.locator('.code-viewer .line span[style*="color"]').first().waitFor({ timeout: 5_000 });
  // The app's mode, not the computer's, picks the syntax colours: dark mode on a light computer needs light ink.
  await tab.emulateMedia({ colorScheme: 'light' });
  await tab.evaluate(() => { document.documentElement.dataset.colorScheme = 'dark'; });
  await tab.waitForFunction(() => {
    const ink = [...document.querySelectorAll('.jini-agent-plugin-source-content .code-viewer .line span[style*="color"]')];
    const luminance = node => getComputedStyle(node).color.match(/\d+/g).slice(0, 3)
      .map(value => (value / 255) ** 2.2).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    return ink.length > 0 && ink.every(node => luminance(node) > 0.15);
  }, null, { timeout: 5_000 });
  assert.equal(await body.getByRole('heading').textContent(), path);
  assert.equal(await skill.getAttribute('aria-selected'), 'true');
  assert.equal(await tree.locator('[role="treeitem"][tabindex="0"]').count(), 1);
  await nested.focus();
  await nested.press('ArrowLeft');
  await skill.waitFor({ state: 'detached' });
  assert.equal(await nested.getAttribute('aria-expanded'), 'false');
  await tab.keyboard.press('Escape');
  await files.waitFor({ state: 'hidden' });
  const toolId = 'agent_plugins.uninstall';
  const pending = app.send(tab, [{ toolId, input: { id } }]);
  void pending.catch(() => {});
  await approvalCard(tab).waitFor();
  assert.ok((await app.call('agent_plugins.list', {})).some(row => row.id === id));
  await answerApproval(tab, 'Allow once');
  assert.equal(toolOutput((await pending).results[0], toolId).removed, id);
  assert.ok(!(await app.call('agent_plugins.list', {})).some(row => row.id === id));
  await row.waitFor({ state: 'detached' });
  proveTool(t, toolId, 'lobby');
});

test('boot-seeded guidance is bundled and cannot be uninstalled', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t);
  const bundled = (await app.call('agent_plugins.list', {})).find(row => row.id === 'how-jenzi-works');
  assert.equal(bundled?.origin, 'bundled', 'The management list must recognize the reviewed guidance digest');
  const response = await app.request('agent_plugins.uninstall', { id: bundled.id });
  assert.equal((await response.json()).code, 'AGENT_PLUGIN_NOT_UNINSTALLABLE');
});

test('the lobby agent installs and toggles a local skills-only plugin through the bridge', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t);
  const id = 'agent-switch';
  const zipBase64 = (await pluginArchive(id)).toString('base64');
  const steps = [
    { toolId: 'agent_plugins.install', input: { zipBase64 } },
    { toolId: 'agent_plugins.enable', input: { id } },
    { toolId: 'agent_plugins.disable', input: { id } },
  ];
  const confirm = async ({ html }) => {
    assert.match(html, /Install this Agent plugin/);
    assert.match(html, /agent-switch/);
    assert.ok(!(await app.call('agent_plugins.list', {})).some(row => row.id === id));
    return 'approve';
  };
  const declined = await app.turn(steps.slice(0, 1), undefined, { onApproval: () => 'deny' });
  assert.equal(declined.approvals, 1);
  assert.match(JSON.stringify(declined.results[0]), /denied|declined/i);
  assert.ok(!(await app.call('agent_plugins.list', {})).some(row => row.id === id));

  const { results, approvals } = await app.turn(steps, undefined, { onApproval: confirm });
  assert.equal(approvals, 1);
  const [installed, enabled, disabled] = results.map((result, index) => toolOutput(result, steps[index].toolId));
  const row = installed.find(plugin => plugin.id === id);
  assert.equal(row.enabled, true);
  assert.deepEqual(row.skills, [id]);
  assert.deepEqual(enabled, { ...row, changed: false });
  assert.deepEqual(disabled, { ...row, enabled: false });
  assert.deepEqual((await app.call('agent_plugins.list', {})).find(plugin => plugin.id === id), disabled);
  for (const { toolId } of steps) proveTool(t, toolId, 'lobby');
});

test('the lobby agent can manage a regular plugin and needs approval to remove it', { timeout: 120_000 }, async t => {
  const app = await openPluginsApp(t);
  const id = 'probe-widget';
  const steps = [
    { toolId: 'plugins.install', input: { path: app.folder } },
    { toolId: 'plugins.enable', input: { id } },
    { toolId: 'plugins.list', input: {}, read: true },
    { toolId: 'plugins.disable', input: { id } },
  ];
  const { results, approvals } = await app.turn(steps, undefined, {
    onApproval: async ({ html }) => {
      assert.match(html, /Install this plugin/);
      assert.match(html, /Probe Widget/i);
      assert.ok(!(await app.call('plugins.list', {})).plugins.some(plugin => plugin.id === id));
      return 'approve';
    },
  });
  assert.equal(approvals, 1);
  const [installed, enabled, list, disabled] = results.map((result, index) => toolOutput(result, steps[index].toolId));
  assert.equal(installed.id, id);
  assert.equal(installed.enabled, true);
  assert.deepEqual(enabled, { ...installed, changed: false });
  assert.deepEqual(list.plugins.find(plugin => plugin.id === id), installed);
  assert.deepEqual(disabled, { ...installed, enabled: false });
  const saved = async () => (await app.call('plugins.list', {})).plugins.find(plugin => plugin.id === id);
  assert.deepEqual(await saved(), disabled);
  for (const { toolId } of steps) proveTool(t, toolId, 'lobby');
  const toolId = 'plugins.remove';
  assert.deepEqual(await app.call('plugins.enable', { id }), { ...installed, changed: true });
  for (const decision of ['deny', 'approve']) {
    const outcome = await app.turn([{ toolId, input: { id } }], undefined, {
      onApproval: async () => { assert.deepEqual(await saved(), installed); return decision; },
    });
    assert.equal(outcome.approvals, 1);
    assert.deepEqual(await saved(), decision === 'deny' ? installed : undefined);
    if (decision === 'approve') assert.deepEqual(toolOutput(outcome.results[0], toolId), { id, removed: true });
  }
  proveTool(t, toolId, 'lobby');
});

test('package preview leaves its file list clear and uses equally tall window controls', { timeout: 120_000 }, async t => {
  const fixture = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const zip = await pluginArchive('measure-window');
  await fixture.call('agent_plugins.install', { zipBase64: zip.toString('base64') });
  const tab = await browserTab(fixture, '/agent-plugins');
  const inspect = tab.getByRole('button', { name: /Inspect package files.*Measure Window/i });
  await inspect.click({ timeout: 12_000 });
  const dialog = tab.getByRole('dialog', { name: /Package files/ });
  const tree = dialog.getByRole('tree', { name: 'Package files' });
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const expand = dialog.locator('[data-preview-modal-stage-fullscreen]');
  const measurements = [];
  for (const width of [390, 1280]) {
    await tab.setViewportSize({ width, height: 800 });
    await tree.waitFor();
    const boxes = await Promise.all([tree, close, expand].map(element => element.boundingBox()));
    assert.ok(boxes.every(Boolean), 'The file tree and both window controls are visible');
    const [files, dismiss, fullscreen] = boxes;
    measurements.push({ width, files, dismiss, fullscreen });
  }
  t.diagnostic(JSON.stringify(measurements));
  for (const { width, files, dismiss, fullscreen } of measurements) {
    const overlap = files.x < fullscreen.x + fullscreen.width && fullscreen.x < files.x + files.width
      && files.y < fullscreen.y + fullscreen.height && fullscreen.y < files.y + files.height;
    assert.equal(overlap, false, 'Fullscreen covers part of the file list at ' + width);
    assert.ok(Math.abs(dismiss.height - fullscreen.height) <= 1, 'Close and Fullscreen heights differ at ' + width);
  }
});

test('a plugin ZIP completing after leaving its upload page is ignored', { timeout: 90_000 }, async t => {
  const fixture = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const tab = await browserTab(fixture, '/agent-plugins?tab=add');
  const zip = await pluginArchive('late-zip');
  await tab.evaluate(() => {
    const original = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'late.zip') await new Promise(resolve => { window.finishLateZip = resolve; });
      return original.call(this);
    };
  });
  await tab.locator('main input[type="file"]').setInputFiles({ name: 'late.zip', mimeType: 'application/zip', buffer: zip });
  await tab.waitForFunction(() => typeof window.finishLateZip === 'function');
  await tab.getByRole('navigation', { name: 'Jenzi navigation' }).getByRole('link', { name: 'Apps', exact: true }).click();
  await tab.getByRole('main').getByRole('heading', { name: 'Apps', exact: true }).waitFor();
  const submitted = tab.waitForRequest(request => request.url().endsWith('/api/tools/call')
    && request.postDataJSON()?.tool === 'agent_plugins.install', { timeout: 3_000 });
  await tab.evaluate(() => window.finishLateZip());
  await assert.rejects(submitted, { name: 'TimeoutError' }, 'A detached upload sent its ZIP to the server');
  assert.ok(!(await fixture.call('agent_plugins.list', {})).some(plugin => plugin.id === 'late-zip'));
});
