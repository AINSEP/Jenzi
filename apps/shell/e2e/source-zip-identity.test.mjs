import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { actionFixture } from './action-fixture.mjs';
import { browserTab, openDownloads } from './browser-tab.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

const timeout = { timeout: 120_000 };

async function fixture(t, platform) {
  useFixturePorts(t, '5760-5769');
  const fx = await actionFixture(t, { sandbox: true, previewListeners: true });
  const { id } = await fx.call('apps.create', { name: 'Pantry Rescue', platform });
  const read = () => fx.call('workspace.read_source', { id });
  const save = async files => fx.call('workspace.write_files', { id, revision: (await read()).revision, files });
  async function download(tab, name) {
    await openDownloads(tab);
    const [item] = await Promise.all([tab.waitForEvent('download', { timeout: 20_000 }),
      tab.getByRole('button', { name, exact: true }).click({ timeout: 15_000 })]);
    const zip = join(fx.scratch, 'source.zip');
    await item.saveAs(zip);
    const extract = async (...args) => (await promisify(execFile)('/usr/bin/unzip', [args[0], zip, ...args.slice(1)],
      { maxBuffer: 5 * 1024 * 1024 })).stdout;
    return { filename: item.suggestedFilename(), paths: (await extract('-Z1')).trim().split('\n'),
      content: path => extract('-p', path) };
  }
  return { fx, id, read, save, download, open: () => browserTab(fx, '/workspace?app=' + id + '&tab=code') };
}

test('a linked workspace downloads its complete named source ZIP with locked starter and custom server intact', timeout, async t => {
  const { fx, id, read, save, open, download } = await fixture(t, 'linked');
  await save({ 'server/worker.ts': 'export default { fetch() { return new Response("Pantry"); } };',
    '__tests__/unit/room.test.mjs': 'export const expected = "room";' });
  const before = await read();
  await writeFile(join(fx.profile, id, 'files', '.env'), 'PRIVATE=fixture-never-ship');
  await fx.call('secrets.save', { appId: id, name: 'ROOM_SECRET', value: 'fixture-never-ship' });
  const tab = await open();
  await openDownloads(tab);
  await tab.getByRole('button', { name: 'Download source ZIP' }).waitFor();
  assert.equal(await tab.getByRole('button', { name: 'Download web ZIP' }).count(), 0);
  const archive = await download(tab, 'Download source ZIP');
  assert.match(archive.filename, /^pantry[-_ ]rescue(?:[-_ ][a-z0-9-]+)?\.zip$/i);
  const expected = Object.keys(before.files).filter(path => path !== 'jenzi.json').sort();
  assert.deepEqual(archive.paths.sort(), expected);
  for (const path of ['package.json', 'package-lock.json', 'web/index.html', 'web/src/main.tsx', 'mobile/src/App.tsx',
    'core/app/dependencies.ts', 'server/worker.ts', '__tests__/unit/room.test.mjs']) {
    assert.ok(expected.includes(path), 'Missing fixture source ' + path);
    assert.equal(await archive.content(path), before.files[path], path);
  }
  assert.deepEqual((await read()).files, before.files);
  assert.equal((await fx.request('shipping.download', { id, webOnly: true })).status, 400);
  assert.equal((await fx.request('shipping.publish_plan', { id })).status, 400);
});

test('web ZIP names the app, keeps imported starter code and prunes only untouched unused template material', timeout, async t => {
  const { fx, id, read, save, open, download } = await fixture(t, 'react');
  await fx.call('workspace.offline_todo', { id });
  const first = await read();
  const tab = await open();
  const get = () => download(tab, 'Download web ZIP');
  const starter = await get();
  assert.equal(await starter.content('core/tasks/hooks.ts'), first.files['core/tasks/hooks.ts']);
  assert.ok(JSON.parse(await starter.content('package.json')).dependencies['@jini-ai/ui']);
  const entry = `import React from 'react'; import {createRoot} from 'react-dom/client';
    createRoot(document.querySelector('#root')).render(<h1>Room open</h1>);`;
  const edited = await save({ 'web/src/main.tsx': entry, 'web/src/App.tsx': 'export default function App() { return null; }',
    'web/src/notes.ts': 'export const draft = "kept even when unused";' });
  const simple = await get();
  assert.match(simple.filename, /^pantry[-_ ]rescue(?:[-_ ][a-z0-9-]+)?\.zip$/i);
  const manifest = JSON.parse(await simple.content('package.json'));
  assert.match(manifest.name, /^pantry-rescue(?:-[a-z0-9-]+)?$/);
  assert.equal(manifest.dependencies['@jini-ai/ui'], undefined);
  assert.ok(manifest.dependencies.react && manifest.dependencies['react-dom']);
  assert.match(await simple.content('web/index.html'), /<title>Pantry Rescue<\/title>/);
  assert.ok(!simple.paths.includes('core/tasks/hooks.ts'));
  assert.equal(await simple.content('web/src/notes.ts'), edited.files['web/src/notes.ts']);
  assert.deepEqual((await read()).files, edited.files);
  const hook = edited.files['core/tasks/hooks.ts'] + '\n// Owner revision retained\n';
  const custom = edited.files['web/index.html'].replace('<title>React app</title>', '<title>Owner title</title>');
  await save({ 'core/tasks/hooks.ts': hook, 'web/index.html': custom });
  const last = await get();
  assert.equal(await last.content('core/tasks/hooks.ts'), hook);
  assert.equal(await last.content('web/index.html'), custom);
});

test('a completed source ZIP download releases its archive stream reader', timeout, async t => {
  const { fx, id, open, download } = await fixture(t, 'react');
  await fx.call('workspace.offline_todo', { id });
  let archiveStream;
  const getReader = ReadableStream.prototype.getReader;
  t.mock.method(ReadableStream.prototype, 'getReader', function (...options) {
    const reader = getReader.apply(this, options);
    const read = reader.read.bind(reader);
    reader.read = async () => {
      const chunk = await read();
      if (chunk.value?.[0] === 0x50 && chunk.value?.[1] === 0x4b) archiveStream = this;
      return chunk;
    };
    return reader;
  });
  const tab = await open();
  const item = await download(tab, 'Download web ZIP');
  assert.ok(item.paths.includes('web/index.html'));
  assert.ok(archiveStream, 'The server streamed the ZIP archive');
  assert.equal(archiveStream.locked, false, 'The archive still has an acquired reader after the download');
});

test('uppercase file extensions save, preview and export like lowercase ones', timeout, async t => {
  const { fx, id, read, save, open, download } = await fixture(t, 'react');
  const entry = "import { createRoot } from 'react-dom/client';\nimport App from './App';\ncreateRoot(document.getElementById('root')!).render(<App />);\n";
  const files = {
    'web/index.html': '<!DocType HTML><HTML><HEAD></HEAD><Body><DIV id="root"></DIV><SCRIPT TYPE="Module" SRC="/src/start.tsx"></Script></BODY></Html>\n',
    'web/src/start.tsx': entry,
    'web/src/App.tsx': "import Card from './Card.TSX';\nimport { label } from './label.TS';\nimport './look.CSS';\nimport data from './data.JSON';\nimport pic from './pic.SVG';\n"
      + "export default function App() { return <><Card title={label + data.name} /><img src={pic} alt=\"\" /></>; }\n",
    'web/src/Card.TSX': 'export default function Card({ title }: { title: string }) { return <h1>{title as string}</h1>; }\n',
    'web/src/label.TS': 'export const label: string = "Pantry";\n',
    'web/src/look.CSS': 'h1 { color: red }\n',
    'web/src/data.JSON': '{"name":" card"}\n',
    'web/src/pic.SVG': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
  };
  await save(files);
  const saved = (await read()).files;
  for (const path of Object.keys(files)) assert.equal(saved[path], files[path], path);
  const built = await fx.call('workspace.build', { id });
  assert.match(built.artifact.html, /Pantry/);
  const tab = await open();
  await openDownloads(tab);
  const archive = await download(tab, 'Download web ZIP');
  for (const path of Object.keys(files)) assert.ok(archive.paths.includes(path), 'Missing from the ZIP: ' + path);
});
