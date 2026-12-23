import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { openDownloads } from './browser-tab.mjs';
test('adding a phone face accepts a real dynamic import of the shared web rule', async t => {
  const f = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await f.call('apps.create', { name: 'Dynamic greeting', platform: 'react' });
  const read = () => f.call('workspace.read_source', { id });
  const original = {
    'core/greeting.ts': 'export const greeting = "Shared greeting";',
    'web/src/App.jsx': "import { greeting } from '../../core/greeting'; export default function App(){ return <h1>{greeting}</h1>; }",
  };
  await f.call('workspace.write_files', { id, revision: (await read()).revision, files: original });
  const path = 'mobile/src/App.tsx';
  const content = [
    "import { useState, useEffect } from 'react';",
    "import { Text } from 'react-native';",
    'export default function App() {',
    "  const [title, setTitle] = useState('');",
    "  useEffect(() => { void import('../../core/greeting').then(m => setTitle(m.greeting)); }, []);",
    '  return <Text>{title}</Text>;',
    '}',
  ].join('\n');
  const toolId = 'apps.add_face';
  const { results } = await f.turn([{ toolId, input: { id, face: 'mobile', files: [{ path, content }] } }], id);
  assert.deepEqual(toolOutput(results[0], toolId).faces, { web: true, mobile: true });
  const { files } = await read();
  assert.equal(files[path], content);
  for (const [file, body] of Object.entries(original)) assert.equal(files[file], body);
});

test('adding a phone face preserves the owner’s start command and compatible React range', async t => {
  const f = await actionFixture(t, { sandbox: true });
  const { id } = await f.call('apps.create', { name: 'Existing web commands', platform: 'react' });
  const read = () => f.call('workspace.read_source', { id });
  const web = await f.call('workspace.write_files', { id, revision: (await read()).revision, files: {
    'web/src/App.jsx': 'export default function App(){ return <h1>Existing</h1>; }',
    'core/rule.ts': 'export const value = 1;',
  } });
  const manifest = JSON.parse(web.files['package.json']);
  manifest.scripts.start = 'vite web --host 127.0.0.1';
  manifest.scripts.test = 'node --test --test-reporter=spec';
  manifest.dependencies.react = '^' + manifest.dependencies.react;
  await writeFile(join(f.profile, id, 'files/package.json'), JSON.stringify(manifest));
  const before = await read();
  await f.call('apps.add_face', { id, face: 'mobile' });
  const after = await read();
  const next = JSON.parse(after.files['package.json']);
  assert.equal(next.scripts.start, manifest.scripts.start);
  assert.equal(next.scripts.test, manifest.scripts.test);
  assert.equal(next.dependencies.react, manifest.dependencies.react);
  assert.ok(next.dependencies.expo && after.files['mobile/index.js']);
  await f.call('apps.remove_added_face', { id, revision: after.revision });
  assert.deepEqual((await read()).files, before.files);
});

test('Greeting grows in either direction, keeping its original face and shared code', { timeout: 90_000 }, async t => {
  const f = await actionFixture(t, { sandbox: true });
  // Choosing Phone starts the Expo download: fail it here, so no case reaches the network.
  await writeFile(join(f.scratch, 'bin', 'npm'), `#!${process.execPath}\nprocess.exit(1);\n`, { mode: 0o700 });
  for (const platform of ['react', 'expo']) {
    const web = platform === 'react';
    const face = web ? 'mobile' : 'web';
    const { id } = await f.call('apps.create', { name: 'Greeting', platform });
    const { revision } = await f.call('workspace.read_source', { id });
    const files = { 'core/greeting.ts': "export const greeting = 'Hello from core';",
      ...web ? { 'web/src/App.jsx': "import React from 'react'; import { greeting } from '../../core/greeting'; export default function App() { return <h1>{greeting}</h1>; }" }
        : { 'mobile/src/App.tsx': 'export default function App() { return null; }', 'core/hooks.ts': 'export {};' } };
    const before = await f.call('workspace.write_files', { id, files, revision });
    const page = await f.page('/workspace?app=' + id + '&tab=preview');
    page.setDefaultTimeout(15_000);
    const add = page.getByRole('button', { name: web ? '+ Add phone face' : '+ Add web face', exact: true });
    const heading = page.frameLocator('iframe[title="React app preview"]').getByRole('heading');
    if (web) await heading.filter({ hasText: 'Hello from core' }).waitFor();
    await add.click();
    const tabs = page.getByRole('tablist', { name: 'Preview face' });
    await tabs.getByRole('tab', { name: web ? 'Phone' : 'Web', selected: true }).waitFor();
    await page.locator('.jenzi-app-nav-kind').filter({ hasText: 'Web and mobile' }).waitFor();
    await openDownloads(page);
    await page.getByRole('button', { name: 'Download web ZIP', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    const after = await f.call('workspace.read_source', { id });
    assert.equal(after.platform, platform);
    assert.equal((await f.call('shipping.download', { id })).revision, after.revision.revisionId);
    assert.deepEqual(await f.call('workspace.backend_status', { id }), { id, state: 'disabled' });
    for (const [path, body] of Object.entries(before.files)) {
      if (!['package.json', 'jenzi.json'].includes(path)) assert.equal(after.files[path], body, path);
    }
    assert.ok(JSON.parse(after.files['package.json']).dependencies.expo);
    assert.equal((await f.request('apps.add_face', { id, face })).status, 400);
    if (!web) await heading.filter({ hasText: /web face/i }).waitFor();
    await tabs.getByRole('tab', { name: 'Phone' }).click();
    await page.locator('.expo-download').getByRole('button', { name: 'Try again' }).waitFor();
    await tabs.getByRole('tab', { name: 'Web' }).click();
    await heading.filter({ hasText: web ? 'Hello from core' : /web face/i }).waitFor();
    await page.getByRole('button', { name: 'Remove the added face' }).click();
    await add.waitFor();
    assert.deepEqual((await f.call('workspace.read_source', { id })).files, before.files);
    await page.close();
  }
});

test('legacy src apps need owner approval and invalid manifests return 400', async t => {
  const f = await actionFixture(t, { sandbox: true });
  const { id } = await f.call('apps.create', { name: 'Older', platform: 'react' });
  const root = join(f.profile, id, 'files');
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'src/main.jsx'), '// legacy');
  const response = await f.request('apps.add_face', { id, face: 'mobile' });
  assert.equal(response.status, 400);
  assert.match(await response.text(), /older src/);
  await writeFile(join(root, 'jenzi.json'), '{');
  for (const tool of ['workspace.read_source', 'workspace.preview', 'workspace.phone_preview']) {
    const refused = await f.request(tool, { id });
    assert.equal(refused.status, 400, tool);
    assert.match((await refused.json()).error, /jenzi\.json/);
  }
});

test('workspace chat adds a face, sees the SDK gate and edits both roots on the next save', { timeout: 90_000 }, async t => {
  const f = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await f.call('apps.create', { name: 'Greeting', platform: 'react' });
  const { revision } = await f.call('workspace.read_source', { id });
  await f.call('workspace.write_files', { id, revision, files: { 'web/src/main.jsx': "document.title = 'Greeting';", 'core/greeting.ts': "export const greeting = 'Hello';" } });
  const { results } = await f.turn([
    // The tool takes the new face's real screens (built on core/); it no longer saves a placeholder.
    { toolId: 'apps.add_face', input: { id, face: 'mobile', files: [{ path: 'mobile/src/App.tsx',
      content: "import { greeting } from '../../core/greeting';\nexport default function App() { return greeting; }" }] } },
    { toolId: 'workspace.phone_qr', input: { action: 'status' } },
    { toolId: 'apps.open', input: { appId: id, tab: 'Phone' } },
  ], id);
  assert.deepEqual(toolOutput(results[0], 'apps.add_face').faces, { web: true, mobile: true });
  const brief = toolOutput(results[0], 'apps.add_face').guidance;
  assert.match(brief, /renders real native UI from React/);
  assert.match(brief, /Before picking any UI component, check/);
  assert.equal(toolOutput(results[1], 'workspace.phone_qr').status, 'sdk-required');
  assert.match(toolOutput(results[2], 'apps.open').route, /phone=1/);
  const grown = await f.call('workspace.read_source', { id });
  assert.equal((await f.request('workspace.write_files', { id, revision: grown.revision, files: { 'jenzi.json': '{}' } })).status, 400);
  const files = { 'mobile/src/App.tsx': 'export default function App() { return null; }', 'web/src/main.jsx': "document.title = 'Both';" };
  const saved = await f.call('workspace.write_files', { id, revision: grown.revision, files });
  for (const [path, text] of Object.entries(files)) assert.equal(saved.files[path], text);
  assert.equal((await f.request('apps.remove_added_face', { id, revision: grown.revision })).status, 400);
  proveTool(t, 'apps.add_face', 'workspace');
  proveTool(t, 'workspace.phone_qr', 'workspace');
});
