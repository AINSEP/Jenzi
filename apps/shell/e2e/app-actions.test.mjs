import assert from 'node:assert/strict';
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
  assert.deepEqual(events.filter(({ kind }) => kind === 'window').map(({ data }) => data), [{ type: 'navigate', route }]);
  await caller.waitForURL(url + route);
  assert.equal(other.url(), url + '/agent-chat');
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
});
