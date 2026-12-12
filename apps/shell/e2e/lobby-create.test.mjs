import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';
import { launchOptions } from '../src/shared/engine-policy.ts';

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
  const { id } = app;
  const route = '/workspace?app=' + id + '&tab=preview' + (platform === 'expo' ? '&phone=1' : '');
  assert.equal(toolOutput(results[4], 'apps.open').route, route);
  await tab.waitForURL(f.url + route);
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
  assert.match(app.guidance, platform === 'expo' ? /core\/hooks.ts/ : /web\/src/);
  if (platform === 'linked') assert.match(app.guidance, /mobile\/src/);
  await tab.close();
  await f.restartShell();
  const turns = await f.call('workspace.turns', { id });
  assert.equal(turns.length, 1);
  for (const path of Object.keys(patches[platform])) assert.ok(turns[0].changes.some(change => change.path === path));
});
