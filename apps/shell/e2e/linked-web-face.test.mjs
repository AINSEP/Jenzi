import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { appFiles, expoDependencies } from '../server/starter.ts';
import { useFixturePorts } from './sandbox-shell.mjs';

const { actionFixture } = await import('./action-fixture.mjs');
const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

// Owner 12-10 (option b): one React for Jenzi, its React apps and the phone, pinned to Expo's.
test('Jenzi, its React starter and the Both starter run the React that Expo pins', async () => {
  const shell = (await json('../package.json')).dependencies;
  const both = (await json('../../../examples/linked-task-list/package.json')).dependencies;
  const react = JSON.parse(appFiles['package.json']).dependencies;
  for (const [where, deps] of [['Jenzi shell', shell], ['React starter', react], ['Both starter', both]]) {
    assert.equal(deps.react, expoDependencies.react, `${where} react`);
    assert.equal(deps['react-dom'], expoDependencies.react, `${where} react-dom`);
  }
});

// The Both web face builds from Jenzi's own packages, so the starter's web face uses only what Jenzi ships.
// The starter still lists lucide-react: the shared phone download carries it for Both apps whose web face imports it.
test('The Both web face imports nothing Jenzi does not ship', async () => {
  const both = (await json('../../../examples/linked-task-list/package.json')).dependencies;
  assert.ok(both['lucide-react'], 'The phone download must keep lucide-react for earlier Both apps');
  const web = new URL('../../../examples/linked-task-list/web/src/', import.meta.url);
  for (const path of await readdir(web, { recursive: true })) {
    if (!/\.tsx?$/.test(path)) continue;
    assert.doesNotMatch(await readFile(new URL(path, web), 'utf8'), /['"]lucide-react['"]/, path);
  }
});

test('A Both app builds its Web face with no Expo download, and only the phone asks for one', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot && process.env.JENZI_E2E_REPO_LOCAL === '1');
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, { scratchRoot, previewListeners: true });
  const { id } = await f.call('apps.create', { name: 'Both web face without the SDK', platform: 'linked' });
  const built = await f.request('workspace.build', { id });
  assert.equal(built.ok, true, await built.clone().text());
  const view = await f.call('workspace.preview', { id });
  assert.equal(view.error, undefined, 'The Web face must not wait for the Expo SDK');
  assert.ok(view.artifact?.webUrl, 'The Web face has a preview');
  // The phone still runs from the approved Expo download, so Preview keeps offering its approval card.
  assert.equal(view.needsExpoSdk, true);
  const tab = await f.page();
  await tab.goto(view.artifact.webUrl);
  await tab.getByText('Fieldnotes', { exact: true }).first().waitFor();
  const phone = await f.request('workspace.phone_preview', { id });
  assert.equal(phone.status, 400);
  assert.match((await phone.json()).error, /approval card/);
});

// The starter's pinned files as earlier commits wrote them, rebuilt from today's template (checked byte for byte
// against 7fc3d8f and c4cc14e when written).
const template = path => readFile(new URL('../../../examples/linked-task-list/' + path, import.meta.url), 'utf8');
function without(text, dependencies, packages = []) {
  const manifest = JSON.parse(text);
  const root = manifest.packages?.[''] ?? manifest;
  for (const name of dependencies) delete root.dependencies[name];
  for (const name of packages) delete manifest.packages[name];
  return JSON.stringify(manifest, null, 2) + '\n';
}
async function earlierPins() {
  const [manifest, lock, mobileConfig] = await Promise.all(['package.json', 'package-lock.json', 'mobile/tsconfig.json'].map(template));
  return {
    // 7fc3d8f: the first core/ web/ mobile/ starter, before @expo/ui and the phone's expo/types.
    '7fc3d8f': {
      'package.json': without(manifest, ['@expo/ui']),
      'package-lock.json': without(lock, ['@expo/ui'], ['node_modules/@expo/ui', 'node_modules/sf-symbols-typescript']),
      'mobile/tsconfig.json': mobileConfig.replace('  "compilerOptions": { "types": ["expo/types"] },\n', ''),
    },
    // c4cc14e: the starter briefly dropped lucide-react.
    'c4cc14e': {
      'package.json': without(manifest, ['lucide-react']),
      'package-lock.json': without(lock, ['lucide-react'], ['node_modules/lucide-react']),
    },
  };
}

// Owner 12-10: Both apps made today in the core/ web/ mobile/ layout keep building after the starter's pins move on.
test('A Both app made with earlier pinned starter files still builds its Web face', { timeout: 180_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot && process.env.JENZI_E2E_REPO_LOCAL === '1');
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, { scratchRoot, previewListeners: true });
  for (const [commit, pins] of Object.entries(await earlierPins())) {
    const { id } = await f.call('apps.create', { name: 'Both from ' + commit, platform: 'linked' });
    for (const [path, content] of Object.entries(pins)) await writeFile(join(f.profile, id, 'files', path), content);
    const source = await f.call('workspace.read_source', { id });
    assert.equal(source.files['package.json'], pins['package.json'], commit + ' pins are in place');
    const built = await f.request('workspace.build', { id });
    assert.equal(built.ok, true, commit + ': ' + await built.clone().text());
    const view = await f.call('workspace.preview', { id });
    assert.equal(view.error, undefined, commit);
    assert.ok(view.artifact?.webUrl, commit + ' has a Web face');
  }
});

// lucide-react comes only with the phone download, so a web face that imports it (every Both app made before
// c4cc14e does) builds from that download and waits for its approval card instead of failing.
test('A Both web face that imports lucide-react waits for the Expo download', { timeout: 180_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot && process.env.JENZI_E2E_REPO_LOCAL === '1');
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, { scratchRoot, previewListeners: true });
  const { id } = await f.call('apps.create', { name: 'Both with lucide icons', platform: 'linked' });
  const source = await f.call('workspace.read_source', { id });
  const app = source.files['web/src/App.tsx'].replace(/^import \{ Check, ClipboardList, NotebookPen, Plus \} from '\.\/ui\/icons\.tsx';$/m,
    "import { Check, ClipboardList, NotebookPen, Plus } from 'lucide-react';");
  assert.notEqual(app, source.files['web/src/App.tsx'], 'the starter imports its icons from ./ui/icons.tsx');
  await f.call('workspace.write_files', { id, revision: source.revision, files: { 'web/src/App.tsx': app } });
  const view = await f.call('workspace.preview', { id });
  assert.match(view.error ?? '', /approval card/, JSON.stringify(view).slice(0, 600));
  assert.equal(view.needsExpoSdk, true);
});
