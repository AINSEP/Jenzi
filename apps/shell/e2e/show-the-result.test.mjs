import assert from 'node:assert/strict';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { engineToolCatalog } from '../server/project-tools/index.ts';
import { checkParity, browserParity as parity } from '../server/tool-parity.ts';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/show-the-result');
const context = { toolId: 'shell.page_context', input: {}, read: true };
const open = input => ({ toolId: 'apps.open', input });
const writes = files => ({ toolId: 'workspace.write_files', input: { files } });
const label = caption => `export default function App() { return <button>${caption}</button>; }`;
const main = "import React from 'react'; import { createRoot } from 'react-dom/client'; import App from './App'; createRoot(document.getElementById('root')).render(<App />);";

test('a scripted app turn can read the built-app memory recipe', { timeout: 60_000 }, async t => {
  const { call, turn } = await actionFixture(t, { scratchRoot, sandbox: true });
  const { id } = await call('apps.create', { name: 'App memory guidance', platform: 'react' });
  const toolId = 'agent_plugin_how_jenzi_works';
  const skill = 'how-jenzi-works';
  const file = 'references/app-memory.json';
  const steps = [undefined, file, 'references/lobby.json', 'references/app-chat.json']
    .map(file => ({ toolId, read: true, input: file ? { skill, file } : { skill } }));
  const { results } = await turn(steps, id, { message: 'Read the guide for showing memory use in the web app we are building.' });
  const reference = toolOutput(results[1], toolId);
  assert.equal(reference.note, undefined, `Expected the app memory reference, got guide fallback: ${reference.note}`);
  const recipe = JSON.parse(reference.guidance);
  assert.equal(recipe.page, 'app-memory');
  assert.match(recipe.sampling, /server's own process tree/);
  assert.match(recipe.sampling, /only processes it owns/);
  assert.match(recipe.sampling, /never the browser/);
  assert.match(recipe.approval, /read-only by default/i);
  assert.match(recipe.approval, /Stop.*owner confirmation/);
  assert.equal(recipe.ui.package, '@jini-ai/ui/resource-monitor');
  assert.deepEqual(recipe.ui.exports, ['useResourceReadings', 'ResourceTable', 'createResourceStop']);
  assert.equal(recipe.ui.tovuPattern, 'apps/desktop/src/renderer/ResourcesPanel.tsx');
  assert.ok(toolOutput(results[0], toolId).guidance.includes(file), 'The guide must list the memory reference');
  const [lobby, appChat] = results.slice(2).map(result => JSON.parse(toolOutput(result, toolId).guidance));
  assert.ok(lobby.appMemory?.includes(file), 'Lobby must point to the built-app memory recipe');
  assert.equal(appChat.appMemory, lobby.appMemory);
  assert.ok(lobby.tools['diagnostics.memory.get']);
  proveTool(t, toolId, 'workspace');
  assert.equal(appChat.tools['diagnostics.memory.get'], lobby.tools['diagnostics.memory.get']);
});

test('scripted agent finishes on its saved result, once and only in the caller', { timeout: 200_000 }, async t => {
  const guide = new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/', import.meta.url);
  const refs = new URL('references/', guide);
  const guideText = (await Promise.all([readFile(new URL('SKILL.md', guide), 'utf8'),
    ...(await readdir(refs)).map(file => readFile(new URL(file, refs), 'utf8'))])).join('\n');
  const catalog = [
    ...[false, true].flatMap(scope => engineToolCatalog(scope).map(({ tool }) => tool)),
    'tool_gaps_list', // Jini's assistant host adds this in lobby chat.
  ];
  assert.deepEqual(checkParity({ parity, catalog, guideText }), []);
  const { url, call, page, send, turn } = await actionFixture(t, { scratchRoot, sandbox: true, previewListeners: true });
  const { id } = await call('apps.create', { name: 'Result fixture', platform: 'react' });
  const workspace = '/workspace?app=' + id;
  const seeded = writes({ 'web/src/main.jsx': main, 'web/src/App.tsx': label('Original button') });
  toolOutput((await turn([seeded], id)).results[0], seeded.toolId);
  const caller = await page(workspace);
  const other = await page(workspace);
  const nav = events => events.filter(({ kind, data }) => kind === 'window' && data.type === 'navigate').map(({ data }) => data);
  async function endsOn(message, steps, route) {
    const { results, events } = await send(caller, steps, message);
    const expected = route ? [{ type: 'navigate', route, actor: 'agent' }] : [];
    assert.deepEqual(nav(events), expected, message + ' must record exactly its final agent navigation');
    if (route) {
      const frame = events.findIndex(({ kind, data }) => kind === 'window' && data.type === 'navigate');
      assert.equal(events[frame + 1]?.kind, 'end', 'Send navigation only when the turn has finished saving its results');
      await caller.waitForURL(url + route);
    }
    for (const [i, step] of steps.entries()) toolOutput(results[i], step.toolId);
    assert.equal(other.url(), url + workspace, 'The other Jenzi window must not move');
    return results.map((result, i) => toolOutput(result, steps[i].toolId));
  }
  const preview = caller.getByRole('tabpanel', { name: 'Preview' });
  await caller.getByRole('tab', { name: 'Code' }).click();
  const code = caller.getByRole('tabpanel', { name: 'Code' });
  const appFile = code.getByRole('treeitem', { name: 'App.tsx', exact: true })
    .and(code.getByTitle('web/src/App.tsx', { exact: true }));
  await appFile.click();
  const before = await endsOn('Change the button text', [
    context, writes({ 'web/src/App.tsx': label('Updated button') }), open({ appId: id, tab: 'Preview' }),
  ], workspace + '&tab=preview');
  assert.equal(before[0].appId, id);
  assert.equal(before[0].route, workspace);
  assert.equal(before[0].tab, 'code');
  assert.equal(before[0].file, 'web/src/App.tsx');
  await preview.frameLocator('iframe').getByRole('button', { name: 'Updated button' }).waitFor({ timeout: 15_000 });

  await endsOn('Edit App.tsx', [
    writes({ 'web/src/App.tsx': label('Edited in Code') }), open({ appId: id, tab: 'Code', file: 'web/src/App.tsx' }),
  ], workspace + '&tab=code&file=web%2Fsrc%2FApp.tsx');
  await appFile.waitFor();
  assert.equal(await appFile.getAttribute('aria-selected'), 'true');
  assert.equal(await code.getByRole('textbox', { name: 'Editor for web/src/App.tsx' }).inputValue(), label('Edited in Code'));

  const board = await call('design.board.create', { id, title: 'Result design board' });
  await call('design.screen.add', { id, boardId: board.id, title: 'First screen', frame: 'phone', x: 0, y: 0, html: '<h1>First</h1>' });
  const designRoute = '/design?app=' + id + '&board=' + board.id;
  const added = { toolId: 'design.screen.add', input: { boardId: board.id, title: 'New screen', frame: 'phone', x: 500, y: 0, html: '<h1>New</h1>' } };
  const designResult = await send(caller, [added, open({ appId: id, boardId: board.id, screenId: '$step0.id' })], 'Add a screen to the board');
  const screen = toolOutput(designResult.results[0], added.toolId);
  toolOutput(designResult.results[1], 'apps.open');
  assert.deepEqual(nav(designResult.events), [{ type: 'navigate', actor: 'agent', route: designRoute + '&screen=' + screen.id }]);
  assert.equal(designResult.events.at(-2).data.type, 'navigate');
  await caller.waitForURL(url + designRoute + '&screen=' + screen.id);
  assert.equal(await caller.getByLabel('Selected screen').inputValue(), screen.id);

  const rename = name => ({ toolId: 'workspace.rename_app', input: { name } });
  await endsOn('Rename this app Roadmap', [rename('Roadmap'), open({ appId: id, tab: 'Code' })], workspace + '&tab=code');
  assert.equal((await call('apps.list', {})).find(app => app.id === id).name, 'Roadmap');
  await caller.getByRole('heading', { name: 'Roadmap', level: 1 }).waitFor();
  const here = caller.url();
  await endsOn('Rename this app Roadmap Now. Stay here.', [rename('Roadmap Now')]);
  assert.equal(caller.url(), here);
  assert.equal((await call('apps.list', {})).find(app => app.id === id).name, 'Roadmap Now');
  await endsOn('What did you just change?', []);
  assert.equal(caller.url(), here);
  await t.test('the agent can read a Design board without leaving the current page', async () => {
    const readBoard = { toolId: 'design.board.open', input: { boardId: board.id, navigate: false }, read: true };
    const [data] = await endsOn('Inspect the Design board. Stay here.', [readBoard]);
    assert.equal(data.screens.find(item => item.id === screen.id).title, 'New screen');
    assert.equal(caller.url(), here);
  });

  await t.test('checks the real linked Expo export', async t => {
    const linked = await call('apps.create', { name: 'Linked task result', platform: 'linked' });
    const linkedCaller = await page('/workspace?app=' + linked.id);
    const task = { toolId: 'workspace.board', input: { command: { type: 'add', title: 'Write the handoff' } } };
    const linkedResult = await send(linkedCaller, [task, open({ appId: linked.id, tab: 'Preview' })], 'Add Write the handoff to my task list');
    const saved = toolOutput(linkedResult.results[0], task.toolId).tasks.find(item => item.title === 'Write the handoff');
    assert.ok(saved);
    assert.ok((await call('workspace.board', { id: linked.id })).tasks.some(item => item.id === saved.id));
    const linkedPreview = '/workspace?app=' + linked.id + '&tab=preview';
    assert.deepEqual(nav(linkedResult.events), [{ type: 'navigate', actor: 'agent', route: linkedPreview }]);
    await linkedCaller.waitForURL(url + linkedPreview);
    const build = await call('workspace.preview', { id: linked.id });
    assert.ok(build.artifact?.webUrl, build.error ?? 'The linked workspace did not build a web Preview');
    await linkedCaller.getByRole('tabpanel', { name: 'Preview' }).frameLocator('iframe[title="React web preview"]')
      .getByRole('checkbox', { name: 'Write the handoff', exact: true }).waitFor({ timeout: 10_000 });
    proveTool(t, task.toolId, 'workspace');
  });

  // Codex verify (slice 1): a Mobile app's Preview is its phone panel, so an agent landing there uses the
  // phone route, where the owner clicks Start instead of the QR starting by itself.
  await t.test('an agent landing on a Mobile app’s Preview opens the phone panel without starting it', async () => {
    const mobile = await call('apps.create', { name: 'Mobile landing', platform: 'expo' });
    const mobileCaller = await page('/workspace?app=' + mobile.id);
    const result = await send(mobileCaller, [open({ appId: mobile.id, tab: 'Preview' })], 'Show me the phone preview');
    assert.deepEqual(nav(result.events), [{ type: 'navigate', actor: 'agent', route: '/workspace?app=' + mobile.id + '&tab=preview&phone=1' }]);
  });

  const lobby = await page();
  const reference = { toolId: 'agent_plugin_how_jenzi_works', read: true, input: { file: 'references/design.json' } };
  const lobbyResult = await send(lobby, [
    context, reference, open({ id }), open({ appId: id, boardId: board.id, screenId: screen.id }),
  ], 'Open the Design result from lobby chat');
  assert.equal(toolOutput(lobbyResult.results[0], context.toolId).page, 'dashboard');
  assert.equal(JSON.parse(toolOutput(lobbyResult.results[1], reference.toolId).guidance).page, 'design');
  assert.deepEqual(nav(lobbyResult.events), [{ type: 'navigate', actor: 'agent', route: designRoute + '&screen=' + screen.id }]);
  await lobby.waitForURL(url + designRoute + '&screen=' + screen.id);
  assert.equal(await lobby.getByLabel('Selected screen').inputValue(), screen.id);
});

test('Diff result opened from Design contains the saved turn’s changes', { timeout: 120_000 }, async t => {
  const { url, call, page, send, turn } = await actionFixture(t, { scratchRoot });
  const { id } = await call('apps.create', { name: 'Diff fixture', platform: 'react' });
  const seeded = writes({ 'web/src/main.jsx': main, 'web/src/App.tsx': label('Original button') });
  toolOutput((await turn([seeded], id)).results[0], seeded.toolId);
  const board = await call('design.board.create', { id, title: 'Diff board' });
  const caller = await page('/design?app=' + id + '&board=' + board.id);
  await caller.getByRole('heading', { name: 'Diff board' }).waitFor();
  const change = writes({ 'web/src/App.tsx': label('Edited from Design') });
  const { results, events } = await send(caller, [change, open({ appId: id, tab: 'Diff' })], 'Edit the button and open the Diff');
  toolOutput(results[0], change.toolId);
  toolOutput(results[1], 'apps.open');
  assert.equal((await call('workspace.read_source', { id })).files['web/src/App.tsx'], label('Edited from Design'));
  const route = '/workspace?app=' + id + '&tab=diff';
  assert.deepEqual(events.filter(({ kind, data }) => kind === 'window' && data.type === 'navigate').map(({ data }) => data),
    [{ type: 'navigate', route, actor: 'agent' }]);
  await caller.waitForURL(url + route);
  await caller.getByRole('tabpanel', { name: 'Diff' }).getByText('Edited from Design', { exact: false }).waitFor({ timeout: 5_000 });
});

test('Claude and Codex expose a small turn-one MCP roster without a browser request', { timeout: 60_000 }, async t => {
  const { probe } = await actionFixture(t, { scratchRoot, probeCodex: true });
  const ordinary = [];
  for (const engine of ['claude', 'codex']) {
    const roster = await probe(engine, 'Rename the current app Roadmap.');
    t.diagnostic(engine + ' ordinary ' + JSON.stringify(roster));
    ordinary.push([engine, roster]);
  }
  const violations = [];
  for (const [engine, roster] of ordinary) {
    const names = Object.values(roster).flat();
    assert.ok(names.includes('search_tools') && names.includes('describe_tool'), engine + ' must expose the tool catalog');
    if (names.length > 12) violations.push(engine + ' turn one has ' + names.length + ' MCP tools (budget 12)');
    if (roster['jenzi-ainsep']) violations.push(engine + ' attached a browser to a local-only turn');
  }
  assert.deepEqual(violations, []);
});
