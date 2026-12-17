import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { followAppLink } from './fixtures/app-link.mjs';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

test('lobby lists, opens the right app and applies the named starter', { timeout: 80_000 }, async t => {
  const { url, call, page, send, turn } = await actionFixture(t);
  const create = { toolId: 'apps.create', input: { name: 'Agent’s linked app', platform: 'linked' } };
  const { results: [created] } = await turn([create]);
  const linked = (await call('apps.list', {})).find(({ name }) => name === create.input.name);
  assert.equal(linked.platform, 'linked');
  assert.equal(toolOutput(created, create.toolId).id, linked.id, JSON.stringify(created));
  const react = await call('apps.create', { name: 'Empty React', platform: 'react' });
  const before = await call('apps.list', {});
  const [caller, other] = [await page(), await page()];
  const open = { toolId: 'apps.open', input: { id: linked.id } };
  const list = { toolId: 'apps.list', input: {}, read: true };
  const { results: [listed, opened], events } = await send(caller, [list, open]);
  assert.deepEqual(toolOutput(listed, list.toolId), before);
  const route = '/workspace?app=' + linked.id;
  assert.equal(toolOutput(opened, open.toolId).route, route);
  assert.equal(events.filter(({ kind }) => kind === 'window').length, 1);
  await followAppLink(caller, events, url + '/', route);
  assert.equal(other.url(), url + '/');
  assert.deepEqual(await call('apps.list', {}), before);

  const windowless = await turn([open]);
  assert.equal(toolOutput(windowless.results[0], open.toolId).route, route);
  assert.equal(windowless.events.some(({ kind }) => kind === 'window'), false);

  const apply = { toolId: 'workspace.apply_starter', input: { starter: 'offline-todo' } };
  const empty = await call('workspace.read_source', { id: react.id });
  assert.deepEqual(empty.files, {});
  const applied = await turn([apply], react.id);
  assert.equal(toolOutput(applied.results[0], apply.toolId).built, true);
  const filled = await call('workspace.read_source', { id: react.id });
  assert.ok(filled.files['web/src/main.jsx']);
  assert.notDeepEqual(filled.revision, empty.revision);
  const refused = await turn([apply], react.id);
  assert.equal(refused.results[0].isError, true);
  assert.match(JSON.stringify(refused.results[0]), /empty project/);
  const unchanged = await call('workspace.read_source', { id: react.id });
  assert.deepEqual(unchanged.files, filled.files);
  assert.deepEqual(unchanged.revision, filled.revision);
  proveTool(t, apply.toolId, 'workspace');
  for (const toolId of ['workspace.refresh_preview', 'workspace.build']) {
    const { results: [result] } = await turn([{ toolId, input: {} }], react.id);
    const output = toolOutput(result, toolId);
    assert.equal(output.built, true);
    assert.equal(output.revision, filled.revision.revisionId);
    assert.equal((await call('workspace.preview', { id: react.id })).artifact.revision, output.revision);
    proveTool(t, toolId, 'workspace');
  }
});

test('a lobby turn discovers, writes and reads only its newly created workspace', { timeout: 75_000 }, async t => {
  const { call, turn } = await actionFixture(t, { sandbox: true });
  const other = await call('apps.create', { name: 'Existing app' });
  const path = 'web/src/App.jsx';
  const content = 'import React from "react"; export default function App() { return <h1>Created here</h1>; }';
  const read = { toolId: 'workspace.read', input: {}, read: true };
  const write = { toolId: 'workspace.write_files', input: { files: [{ path, content }] } };
  const tools = [write.toolId, read.toolId];
  const { results: [denied, created, ...after] } = await turn([
    read,
    { toolId: 'apps.create', input: { name: 'Built in one turn', platform: 'react' } },
    ...tools.map(id => ({ toolId: 'describe_tool', input: { id }, mcp: true })),
    ...tools.map(query => ({ toolId: 'search_tools', input: { query }, mcp: true })),
    write, { ...read, input: { path } },
  ]);
  assert.ok(denied.isError || JSON.stringify(denied).includes('denied'));
  const { id } = toolOutput(created, 'apps.create');
  for (const [index, name] of tools.entries()) {
    const descriptor = after[index];
    assert.ok(!descriptor.isError, name + ' missing after apps.create: ' + JSON.stringify(descriptor.content));
    const hits = JSON.parse(after[index + tools.length].content[0].text);
    assert.ok(hits.some(hit => hit.id === name), 'search_tools omitted ' + name);
  }
  assert.equal(toolOutput(after.at(-2), write.toolId).built, true);
  assert.deepEqual(toolOutput(after.at(-1), read.toolId), { path, content });
  assert.equal((await call('workspace.read_source', { id })).files[path], content);
  assert.deepEqual((await call('workspace.read_source', { id: other.id })).files, {});
});

test('agent board edits affect only this linked app and leave its source untouched', { timeout: 80_000 }, async t => {
  const { call, turn } = await actionFixture(t, { sandbox: true });
  const { id } = await call('apps.create', { name: 'Selected board', platform: 'linked' });
  const sibling = await call('apps.create', { name: 'Sibling board', platform: 'linked' });
  const source = await call('workspace.read_source', { id });
  const toolId = 'workspace.board';
  const other = await call(toolId, { id: sibling.id });
  const title = 'Hand off this workspace';
  const { results: [added] } = await turn([{ toolId, input: { command: { type: 'add', title } } }], id);
  const task = toolOutput(added, toolId).tasks.find(row => row.title === title);
  assert.ok(task?.id);
  assert.equal(task.done, false);
  const { results: [changed] } = await turn([{ toolId, input: { command: { type: 'toggle', id: task.id } } }], id);
  assert.equal(toolOutput(changed, toolId).tasks.find(row => row.id === task.id).done, true);
  const saved = await call(toolId, { id });
  assert.deepEqual(saved.tasks.find(row => row.id === task.id), { ...task, done: true });
  assert.deepEqual(await call(toolId, { id: sibling.id }), other);
  assert.deepEqual((await call('workspace.read_source', { id })).revision, source.revision);
  proveTool(t, toolId, 'workspace');
});
