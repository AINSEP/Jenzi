import assert from 'node:assert/strict';
import { followAppLink } from './fixtures/app-link.mjs';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';
import { browserTab, assertBrowserRequest } from './browser-tab.mjs';
import { launchOptions } from '../src/shared/engine-policy.ts';
import { engineToolCatalog } from '../server/project-tools.ts';

const create = platform => ({ toolId: 'apps.create', input: { name: 'Orchard', platform } });
const read = { toolId: 'workspace.read', input: {}, read: true };
const patches = {
  react: { 'web/src/App.jsx': 'import React from "react"; export default function App(){return <h1>Orchard</h1>}' },
  expo: { 'mobile/src/App.tsx': 'import {Text} from "react-native"; export default function App(){return <Text>Orchard</Text>}', 'core/hooks.ts': 'export const title = "Orchard";' },
  linked: { 'web/src/App.tsx': 'export function App(){return <h1>Orchard</h1>}', 'mobile/src/App.tsx': 'import {Text} from "react-native"; export default function App(){return <Text>Orchard</Text>}' },
};
const write = platform => ({ toolId: 'workspace.write_files', input: { files: Object.entries(patches[platform]).map(([path, content]) => ({ path, content })) } });
function fixture(t) {
  useFixturePorts(t, '5740-5749');
  return actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, selectFixtureModel: true, previewListeners: true });
}

test('ordinary Codex creation and edits have no native shell or write access', () => {
  const options = launchOptions(true, 'codex');
  assert.equal(options.nativeToolAccess, false);
  assert.equal(options.nativeCapabilities.shell, false);
  assert.equal(options.nativeCapabilities.fileWrite, false);
});

test('only the owner can turn off Jenzi-wide edits across windows and restarts without disabling app chat', { timeout: 105000 }, async t => {
  const f = await fixture(t);
  const lobby = await f.page();
  const settings = await browserTab(f, '/settings?tab=agents');
  const toggle = settings.getByRole('switch', { name: 'Jenzi-wide chat can edit apps', exact: true });
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), true);
  const { id } = await f.call('apps.create', { name: 'Protected', platform: 'react' });
  const before = await f.call('workspace.read_source', { id });
  const saved = settings.waitForResponse(r => r.url().endsWith('/api/tools/call') &&
    r.request().postDataJSON()?.tool === 'settings.chat_edits.set');
  await toggle.click();
  assert.equal((await saved).status(), 200);
  await assertBrowserRequest((await saved).request());
  const steps = [create('react'), { toolId: 'apps.trash', input: { id } }, write('react')];
  const { results } = await f.send(lobby, steps, 'Attempt a cross-window edit');
  for (const result of results) assert.ok(result.isError || /denied/i.test(JSON.stringify(result)), JSON.stringify(result));
  assert.deepEqual((await f.call('apps.list', {})).map(app => app.id), [id]);
  assert.equal((await f.call('workspace.read_source', { id })).revision.revisionId, before.revision.revisionId);
  const launch = (await f.log()).find(row => row.args && row.prompt.includes('Attempt a cross-window edit'));
  assert.ok(launch.args.includes('--disallowedTools'));
  const anonymous = await fetch(f.url + '/api/tools/call', { method: 'POST',
    headers: { origin: f.url, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ tool: 'settings.chat_edits.set', input: { enabled: true, previous: false } }) });
  assert.equal(anonymous.status, 403);
  await lobby.close();
  await settings.close();
  await f.restartShell();
  assert.deepEqual(await f.call('settings.chat_edits.get', {}), { enabled: false });
  const afterRestart = await f.turn([{ toolId: 'apps.list', input: {}, read: true }, create('react')]);
  assert.ok(JSON.stringify(toolOutput(afterRestart.results[0], 'apps.list')).includes(id));
  assert.ok(afterRestart.results[1].isError || /denied/i.test(JSON.stringify(afterRestart.results[1])));
  const scoped = await f.turn([write('react')], id);
  toolOutput(scoped.results[0], 'workspace.write_files');
  assert.equal((await f.call('workspace.read_source', { id })).files['web/src/App.jsx'], patches.react['web/src/App.jsx']);
  await f.call('settings.chat_edits.set', { enabled: true, previous: false });
  assert.ok(toolOutput((await f.turn([create('react')])).results[0], 'apps.create').id);
});

test('a failed native reply still finalizes saved creation edits once and revokes its workspace', { timeout: 75000 }, async t => {
  const f = await fixture(t);
  const steps = [create('react'), write('react'), create('expo')];
  const response = await f.request('agent.reply', { selection: { agentId: 'claude', model: 'claude-sonnet-fixture' },
    prompt: 'Fixture fail after tools. Fixture tool calls ' + Buffer.from(JSON.stringify(steps)).toString('base64url') }, 'text/event-stream');
  const stream = await response.text();
  assert.match(stream, /event: error/);
  const apps = await f.call('apps.list', {});
  assert.equal(apps.length, 1);
  const { id } = apps[0];
  assert.equal((await f.call('workspace.turns', { id })).length, 1);
  assert.match(stream, /event: workspace/);
  const denied = await f.turn([read]);
  assert.ok(denied.results[0].isError || JSON.stringify(denied.results[0]).includes('denied'));
});

for (const platform of Object.keys(patches)) test('lobby writes, builds, lands and keeps history for ' + platform, { timeout: 105000 }, async t => {
  const f = await fixture(t);
  const tab = await f.page();
  const { events, results } = await f.send(tab, [create(platform), read, write(platform),
    { toolId: 'workspace.build', input: {} }, { toolId: 'apps.open', input: { appId: '$step0.id', tab: 'Preview' } }], 'Create Orchard and open Preview.');
  const app = toolOutput(results[0], 'apps.create');
  // Before apps.create selects a platform, only the common guides belong in the actual CLI prompt.
  const log = await f.log();
  const launch = log.find(row => row.args && row.prompt.includes('Create Orchard and open Preview.'));
  assert.ok(launch, 'Missing the creation turn launch');
  const overlay = launch.args.join('\n') + '\n' + launch.prompt;
  assert.match(overlay, /### how-jenzi-works \/ how-jenzi-works/);
  assert.match(overlay, /### software-engineering \/ software-engineering/);
  assert.doesNotMatch(overlay, /### (react|expo-rn) \//);
  // A paged result would hide the creation id and the guide text from the very first write.
  assert.equal(log.find(row => row.toolId === 'apps.create')?.readToolResultPages, 0);
  assert.ok(JSON.stringify(app).length < 12_000);
  assert.equal(app.guidance.includes('renders real native UI from React'), platform !== 'react');
  assert.equal(app.guidance.includes('Before picking any UI component, check'), platform !== 'react');
  if (platform === 'expo') {
    assert.deepEqual(toolOutput(results[1], 'workspace.read').files, [], 'Planning must start empty');
    assert.match(app.guidance, /<Switch label="Quiet mode" value=\{quiet\} onValueChange=\{setQuiet\}/);
  }
  assert.match(app.guidance, /Required guide excerpts/);
  assert.doesNotMatch(app.guidance, /could not be loaded/);
  assert.match(app.guidance, /Business logic\*\* owns decisions/);
  assert.match(app.guidance, /Keep dependencies explicit/);
  assert.equal(app.guidance.includes('The Orchestrator is the only layer'), platform !== 'expo');
  assert.equal(app.guidance.includes('If the app already has a layout'), platform !== 'react');
  const { id } = app;
  const route = '/workspace?app=' + id + '&tab=preview' + (platform === 'expo' ? '&phone=1' : '');
  assert.equal(toolOutput(results[4], 'apps.open').route, route);
  await followAppLink(tab, events, f.url + '/', route);
  await tab.getByRole('tabpanel', { name: 'Preview' }).waitFor();
  const saved = await f.call('workspace.read_source', { id });
  for (const [path, content] of Object.entries(patches[platform])) assert.equal(saved.files[path], content);
  for (const [index, name] of [[2, 'workspace.write_files'], [3, 'workspace.build']]) {
    const status = toolOutput(results[index], name);
    assert.equal(status.built, platform !== 'expo');
    assert.equal(status.revision, saved.revision.revisionId);
    if (platform !== 'react') assert.match(status.checked, /phone/i);
  }
  assert.equal(events.find(frame => frame.kind === 'workspace')?.data.revision.revisionId, saved.revision.revisionId);
  assert.match(app.guidance, /workspace\.read/);
  assert.match(app.guidance, platform === 'expo' ? /core\/<feature>\/hooks\.ts/ : /web\/src/);
  if (platform === 'linked') assert.match(app.guidance, /mobile\/src/);
  await tab.close();
  await f.restartShell();
  const turns = await f.call('workspace.turns', { id });
  assert.equal(turns.length, 1);
  for (const path of Object.keys(patches[platform])) assert.ok(turns[0].changes.some(change => change.path === path));
});

for (const platform of ['expo', 'react']) test('the write catalog advertises both accepted file shapes for ' + platform,
  { timeout: 75_000 }, async t => {
    const f = await fixture(t);
    const toolId = 'workspace.write_files';
    const { results: [created, described, written] } = await f.turn([
      create(platform), { toolId: 'describe_tool', input: { id: toolId }, mcp: true },
      { toolId, input: { files: patches[platform] } },
    ]);
    const { id } = toolOutput(created, 'apps.create');
    const output = toolOutput(written, toolId);
    const saved = await f.call('workspace.read_source', { id });
    assert.equal(output.revision, saved.revision.revisionId);
    for (const [path, content] of Object.entries(patches[platform])) assert.equal(saved.files[path], content);
    assert.ok(!described.isError, JSON.stringify(described));
    const descriptor = described.structuredContent ?? JSON.parse(described.content[0].text);
    for (const schema of [descriptor.inputSchema, engineToolCatalog(true).find(row => row.tool === toolId).capability.inputSchema]) {
      assert.deepEqual(schema.properties.files.anyOf.map(({ type }) => type), ['array', 'object']);
    }
    assert.deepEqual(descriptor.inputExample.files.map(file => Object.keys(file).sort()), [['content', 'path']]);
  });

for (const platform of ['expo', 'react']) test('published workspace aliases execute in the creation turn for ' + platform,
  { timeout: 75_000 }, async t => {
    const f = await fixture(t);
    const aliases = [
      ['workspace.run_tests', 'tool_workspace_run_tests_56fcd887', {}],
      ['workspace.write_files', 'tool_workspace_write_files_4189b9e7', write(platform).input],
      ['workspace.read', 'tool_workspace_read_13bc067c', { path: Object.keys(patches[platform])[0] }],
    ];
    const { results: [created, ...results], approvals } = await f.turn([
      create(platform),
      ...aliases.flatMap(([id, toolId, input]) => [
        { toolId: 'describe_tool', input: { id }, mcp: true }, { toolId, input, mcp: true },
      ]),
    ]);
    const { id } = toolOutput(created, 'apps.create');
    const saved = await f.call('workspace.read_source', { id });
    assert.equal(approvals, 0);
    for (const [index, [canonical, alias]] of aliases.entries()) {
      const descriptor = results[index * 2];
      assert.ok(!descriptor.isError, JSON.stringify(descriptor));
      const published = descriptor.structuredContent ?? JSON.parse(descriptor.content[0].text);
      assert.equal(published.callAs, 'direct');
      assert.ok(JSON.stringify(published.call).includes(alias), JSON.stringify(published.call));
      const output = toolOutput(results[index * 2 + 1], canonical);
      if (canonical === 'workspace.run_tests') assert.deepEqual(output, { status: 'empty', message: 'No tests yet' });
      if (canonical === 'workspace.write_files') {
        assert.equal(output.revision, saved.revision.revisionId);
        for (const [path, content] of Object.entries(patches[platform])) assert.equal(saved.files[path], content);
      }
      if (canonical === 'workspace.read') {
        const { path } = aliases[index][2];
        assert.deepEqual(output, { path, content: patches[platform][path] });
      }
    }
  });

test('project capacity does not set the per-call write, face or delete limits', () => {
  const catalog = new Map(engineToolCatalog(true).map(({ tool, capability }) => [tool, capability.inputSchema.properties]));
  assert.equal(catalog.get('workspace.write_files').files.anyOf[0].maxItems, 25);
  assert.equal(catalog.get('apps.add_face').files.maxItems, 25);
  assert.equal(catalog.get('workspace.delete_files').paths.maxItems, 48);
});

test('owner batches count files and UTF-8 bytes across both shapes, while the editor keeps its own limit', { timeout: 75_000 }, async t => {
  const f = await fixture(t);
  const { id } = await f.call('apps.create', { name: 'Owner batches', platform: 'react' });
  const { revision } = await f.call('workspace.read_source', { id });
  const entries = Array.from({ length: 24 }, (_, i) => ({ path: `core/file${i}.ts`, content: 'export {};' }));
  const prefix = '//';
  const free = 48_000 - entries.reduce((total, file) => total + Buffer.byteLength(file.content), 0) - prefix.length;
  const entry = { path: 'web/src/main.jsx', content: prefix + 'é'.repeat(free / 2) };
  const exact = [...entries, entry];
  const extra = [...entries, { ...entry, content: entry.content + '!' }];
  const tooMany = [...exact, { path: 'core/oneMore.ts', content: '' }];
  for (const invalid of [extra, tooMany]) {
    for (const files of [invalid, Object.fromEntries(invalid.map(file => [file.path, file.content]))]) {
      const refused = await f.request('workspace.write_files', { id, files, revision });
      assert.equal(refused.status, 400);
      assert.match((await refused.json()).error, /at most 25 files and 48 KB.*nothing was saved/);
      assert.deepEqual((await f.call('workspace.read_source', { id })).revision, revision);
    }
  }
  const saved = await f.call('workspace.write_files', { id, files: exact, revision });
  for (const { path, content } of exact) assert.equal(saved.files[path], content, path);
  const content = '//'.padEnd(64_000, 'x');
  const edited = await f.call('workspace.save_file', { id, revision: saved.revision, path: entry.path, content });
  assert.equal(edited.files[entry.path], content);
  const tooBig = await f.request('workspace.save_file', { id, revision: edited.revision, path: entry.path, content: content + '!' });
  assert.equal(tooBig.status, 400);
  assert.match((await tooBig.json()).error, /64000 bytes/);
  assert.deepEqual((await f.call('workspace.read_source', { id })).revision, edited.revision);
});

test('the scoped write tool rejects an oversized path map atomically, then keeps both smaller saves', { timeout: 75_000 }, async t => {
  const f = await fixture(t);
  const { id } = await f.call('apps.create', { name: 'Batch limits', platform: 'react' });
  const batch = files => ({ toolId: 'workspace.write_files', input: { files } });
  const oversized = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`core/file${i}.ts`, 'export const value = 1;']));
  const title = 'export const title = "Orchard";';
  const { results } = await f.turn([write('react'), batch(oversized),
    { ...read, input: { includeRevision: true } }, batch({ 'core/title.ts': title })], id);
  assert.equal(results[1].isError, true);
  assert.match(JSON.stringify(results[1]), /at most 25 files.*nothing was saved/);
  assert.equal(toolOutput(results[2], 'workspace.read').revision.revisionId,
    toolOutput(results[0], 'workspace.write_files').revision, 'The rejected batch changed the revision');
  const saved = await f.call('workspace.read_source', { id });
  assert.equal(saved.files['web/src/App.jsx'], patches.react['web/src/App.jsx']);
  assert.equal(saved.files['core/title.ts'], title);
  for (const path of Object.keys(oversized)) assert.ok(!Object.hasOwn(saved.files, path), path);
  assert.equal(toolOutput(results[3], 'workspace.write_files').revision, saved.revision.revisionId);
});

test('the agent gateway returns batching instructions for oversized write and face arrays before any save', { timeout: 75_000 }, async t => {
  const f = await fixture(t);
  const { id } = await f.call('apps.create', { name: 'Array limits', platform: 'react' });
  const { revision } = await f.call('workspace.read_source', { id });
  const files = Array.from({ length: 26 }, (_, i) => ({ path: `mobile/src/File${i}.tsx`, content: 'export {};' }));
  const { results } = await f.turn([
    { toolId: 'workspace.write_files', input: { files } },
    { toolId: 'apps.add_face', input: { face: 'mobile', files } },
  ], id);
  assert.equal(results.length, 2);
  for (const result of results) {
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result), /at most 25 files and 48 KB.*nothing was saved.*several batches/);
  }
  assert.deepEqual((await f.call('workspace.read_source', { id })).revision, revision);
});
