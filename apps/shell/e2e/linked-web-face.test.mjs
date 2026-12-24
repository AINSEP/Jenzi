import { bindWorkspacePreview } from '../server/composition/slices/preview.ts';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isLinkedScaffold, isLinkedSourcePath, linkedLayout } from '@jenzi/preview/server';
import { changePackages, linkedPackageEdits } from '../server/dependencies.ts';
import { createProjects } from '../server/projects.ts';
import { createTurnChanges } from '../server/turn-changes.ts';
import { workspaceScaffold } from '../server/composition/slices/apps.ts';
import { appFiles, expoDependencies } from '../server/starter.ts';
import { registryFixture } from './package-registry-fixture.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

const { actionFixture, toolOutput } = await import('./action-fixture.mjs');
// No Expo SDK is needed for the Web face, so this runs in the normal CI shards. A repo-local run keeps its scratch
// under the repo, the way actionFixture requires.
const fixtureOptions = { previewListeners: true, ...process.env.JENZI_TEST_SCRATCH_ROOT && { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT } };
const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

test('the linked starter locks the same development-only code checks as the shell', async () => {
  const shell = await json('../package.json');
  const linked = await json('../../../examples/linked-task-list/package.json');
  const lock = await json('../../../examples/linked-task-list/package-lock.json');
  assert.equal(linked.scripts.check, 'node jenzi-check.mjs');
  assert.equal(linked.scripts.test, 'node --test');
  for (const name of ['eslint', 'eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript', 'dependency-cruiser', 'oxlint']) {
    const pin = shell.devDependencies[name];
    assert.match(pin, /^\d+\.\d+\.\d+$/, name);
    assert.equal(linked.devDependencies[name], pin, name);
    assert.equal(lock.packages[''].devDependencies[name], pin, name);
    assert.equal(lock.packages['node_modules/' + name].version, pin, name);
    assert.equal(linked.dependencies[name], undefined, name);
    assert.equal(shell.dependencies[name], undefined, name);
  }
});

async function budgetFixture(t, ports = {}, apps = {}, publisher) {
  const app = await mkdtemp(join(tmpdir(), 'jenzi-linked-budget-'));
  const files = join(app, 'files');
  const signal = new AbortController().signal;
  let builds = 0;
  const projects = createProjects({ scaffold: workspaceScaffold, location: () => app, root: async () => files, summary: async () => ({ platform: 'linked' }), ...apps },
    host => ({
      ...publisher?.(host),
      isLinkedScaffold, isLinkedSourcePath: (path, source) => isLinkedSourcePath(path, source && linkedLayout(source)),
      pendingBuild: () => undefined, pendingBuilds: () => [], close: async () => {}, sourceChanged: () => {},
      forgetPhone: () => {}, build: async () => { builds++; return { preview: null }; },
      rememberBuild: async () => ({ artifact: null }),
      ...ports,
    }), () => {}, { record: () => {} });
  t.after(async () => {
    try { await projects.close(); }
    finally { await rm(app, { recursive: true, force: true }); }
  });
  await mkdir(join(files, 'core'), { recursive: true });
  return { files, projects, signal, builds: () => builds, read: () => projects.readWorkspace('fixture', signal),
    update: (expectedRevision, patch, editorSave = false, more = {}) => projects.update({ id: 'fixture', expectedRevision, patch, signal, editorSave, ...more }) };
}

test('saved source lists binary assets separately from text and excludes protected paths', async t => {
  const { files, projects } = await budgetFixture(t);
  assert.deepEqual((await projects.readSource('fixture')).assets, {});
  await mkdir(join(files, 'assets'));
  const jpg = Buffer.from([255, 216, 255, 217]);
  await writeFile(join(files, 'assets/photo.jpg'), jpg);
  await writeFile(join(files, 'assets/.env'), jpg);
  await writeFile(join(files, 'outside.jpg'), jpg);
  const source = await projects.readSource('fixture');
  assert.deepEqual(source.files, {});
  assert.deepEqual(source.assets, {
    'assets/photo.jpg': { sha256: createHash('sha256').update(jpg).digest('hex'), size: jpg.length },
  });
});

test('the project saves, replaces and deletes binary assets as revision changes', async t => {
  const { files, projects, signal } = await budgetFixture(t);
  await writeFile(join(files, 'core/logic.ts'), 'export {};');
  const id = 'fixture';
  const path = 'assets/photo.jpg';
  const initial = await projects.readSource(id);
  const update = (snapshot, edit) => projects.update({ id, signal, expectedRevision: snapshot.revision, ...edit });
  const added = await update(initial, { assetPatch: { [path]: Buffer.from([255, 216, 255, 217]) } });
  assert.equal(added.assets[path].size, 4);
  await assert.rejects(update(added, { assetPatch: { 'assets/../outside.jpg': Buffer.from([255]) } }), /outside the editable/);
  await assert.rejects(update(added, { assetPatch: { 'assets/../../outside.jpg': Buffer.from([255]) } }), /outside the editable/);
  const replaced = await update(added, { assetPatch: { [path]: Buffer.from([255, 216, 128, 255, 217]) } });
  assert.equal(replaced.assets[path].size, 5);
  const saved = await projects.readOutputSource(id, signal);
  const removed = await update(replaced, { deletePaths: [path] });
  assert.deepEqual(removed.assets, {});
  assert.deepEqual(Buffer.from(saved.assetBytes[path]), Buffer.from([255, 216, 128, 255, 217]));
});

test('undo refuses the whole turn when it changed a binary asset and text', async t => {
  const { files, projects, signal } = await budgetFixture(t);
  const id = 'fixture';
  const sourcePath = 'core/logic.ts';
  const assetPath = 'assets/photo.jpg';
  await writeFile(join(files, sourcePath), 'export {};');
  const initial = await projects.readSource(id);
  const { turnId } = projects.beginTurn(id, initial, await realpath(files));
  await projects.update({ id, signal, turnId, expectedRevision: initial.revision,
    patch: { [sourcePath]: 'export const saved = true;' }, assetPatch: { [assetPath]: Buffer.from([255, 216, 255, 217]) } });
  const finished = await projects.finishTurn(id, turnId, signal);
  assert.equal(finished.binaryEdit, true);
  assert.equal((await projects.listTurns(id))[0].binaryEdit, true);
  await assert.rejects(projects.undoTurn(id, turnId, signal), /turn changed a binary file/i);
  const current = await projects.readSource(id);
  assert.equal(current.files[sourcePath], 'export const saved = true;');
  assert.equal(current.assets[assetPath].size, 4);
});

test('a save stays a save when the preview cannot be activated', async t => {
  const failures = [];
  let released = 0;
  const { projects, update } = await budgetFixture(t, {
    build: async () => ({ preview: null, reservation: { release: async () => { released++; } } }),
    rememberBuild: async () => { throw new Error('The Expo preview index could not be read.'); },
    rememberBuildFailure: (id, revision, error) => failures.push({ revision, error: error.message }),
  });
  const before = await projects.readSource('fixture');
  const saved = await update(before.revision, { 'core/logic.ts': 'export const saved = true;' });
  assert.equal((await projects.readSource('fixture')).files['core/logic.ts'], 'export const saved = true;');
  assert.deepEqual(failures, [{ revision: saved.revision.revisionId, error: 'The Expo preview index could not be read.' }]);
  assert.equal(released, 1);
});

test('a first save that cannot switch to Expo saves nothing, so it can be tried again', async t => {
  let platform = 'react';
  let failing = true;
  const { projects, update } = await budgetFixture(t, { evict: () => {} }, {
    summary: async () => ({ platform }),
    setPlatform: async (id, next) => {
      if (failing) throw new Error('The app record could not be written.');
      platform = next;
    },
  });
  const save = async () => update((await projects.readSource('fixture')).revision, { 'core/logic.ts': 'export const saved = true;' }, false, { requestedPlatform: 'expo' });
  await assert.rejects(save(), /app record could not be written/);
  assert.deepEqual((await projects.readSource('fixture')).files, {});
  failing = false;
  await save();
  assert.equal(platform, 'expo');
  assert.equal((await projects.readSource('fixture')).files['core/logic.ts'], 'export const saved = true;');
});

test('only the generated root lock has a larger workspace read budget', async t => {
  const { files, projects, read } = await budgetFixture(t);
  const lock = await readFile(new URL('../../../examples/linked-task-list/package-lock.json', import.meta.url), 'utf8');
  const path = join(files, 'package-lock.json');
  await writeFile(path, lock);
  assert.equal((await read()).files['package-lock.json'], lock);
  assert.equal((await projects.readSource('fixture')).files['package-lock.json'], lock);
  await writeFile(path, ' '.repeat(416_001));
  await assert.rejects(read(), { code: 'too_large', message: /package-lock\.json.*416000-byte/ });
  await writeFile(path, lock);
  await writeFile(join(files, 'core/logic.ts'), ' '.repeat(64_001));
  await assert.rejects(read(), { code: 'too_large', message: /core\/logic\.ts.*64000-byte/ });
});

test('400 small source files survive a revisioned edit, while a 401st file is refused before preview', async t => {
  const { files, projects, read, update, builds } = await budgetFixture(t);
  for (let index = 0; index < 400; index++) await writeFile(join(files, 'core', index + '.ts'), 'export {};');
  assert.equal(Object.keys((await read()).files).length, 400);
  const before = await projects.readSource('fixture');
  assert.equal(Object.keys(before.files).length, 400);
  const saved = await update(before.revision, { 'core/399.ts': 'export const last = true;' }, true);
  assert.equal(Object.keys(saved.files).length, 400);
  assert.notEqual(saved.revision.revisionId, before.revision.revisionId);
  await assert.rejects(update(before.revision, { 'core/399.ts': 'export {};' }, true), /project changed/i);
  await assert.rejects(update(saved.revision, { 'core/400.ts': 'export {};' }), /400 files/);
  assert.equal(builds(), 0);
  const reread = await projects.readSource('fixture');
  assert.deepEqual(reread.revision, saved.revision);
  assert.equal(reread.files['core/399.ts'], 'export const last = true;');
  assert.equal(Object.hasOwn(reread.files, 'core/400.ts'), false);
  await writeFile(join(files, 'core/400.ts'), 'export {};');
  await assert.rejects(read(), /source tree limits/);
  await assert.rejects(projects.readSource('fixture'), { code: 'LIMIT' });
});

test('the 3,424,000-byte snapshot budget counts the lock and UTF-8 bytes across raw reads, Jini and saves', async t => {
  const { files, projects, read, update, builds, signal } = await budgetFixture(t);
  await writeFile(join(files, 'package-lock.json'), '{}'.padEnd(416_000));
  const full = '//' + 'é'.repeat(31_999);
  assert.equal(Buffer.byteLength(full), 64_000);
  for (let index = 0; index < 46; index++) await writeFile(join(files, 'core', index + '.ts'), full);
  await writeFile(join(files, 'core/46.ts'), '//'.padEnd(63_997));
  const tail = 'core/tail.ts';
  await writeFile(join(files, tail), '//a');
  const raw = await read();
  assert.equal(Object.values(raw.files).reduce((total, text) => total + Buffer.byteLength(text), 0), 3_424_000);
  const before = await projects.readSource('fixture');
  assert.deepEqual(before.files, raw.files);
  await assert.rejects(update(before.revision, { [tail]: '//é' }), /3424000 bytes/);
  await assert.rejects(update(before.revision, { [tail]: '//é' }, true), /3424000 bytes/);
  // Same total, but a linked source path must never inherit the lockfile's allowance.
  await assert.rejects(update(before.revision, { 'core/0.ts': full + 'x', [tail]: '//' }), /64000 bytes/);
  assert.equal(builds(), 0);
  assert.deepEqual((await projects.readSource('fixture')).revision, before.revision);
  assert.equal(await readFile(join(files, tail), 'utf8'), '//a');
  const cwd = await realpath(files);
  const exact = projects.beginTurn('fixture', before, cwd);
  exact.observeNativeTool({ type: 'tool_use', id: 'exact', name: 'Bash', input: {} });
  exact.observeNativeTool({ type: 'tool_result', toolUseId: 'exact', isError: false });
  assert.equal((await projects.finishTurn('fixture', exact.turnId, signal)).untrackedNativeEdit, undefined);
  // A temporary overflow at receipt time must remain untracked even when the final read is back in budget.
  const overflow = projects.beginTurn('fixture', before, cwd);
  overflow.observeNativeTool({ type: 'tool_use', id: 'overflow', name: 'Bash', input: {} });
  await writeFile(join(files, tail), '//é');
  overflow.observeNativeTool({ type: 'tool_result', toolUseId: 'overflow', isError: false });
  await assert.rejects(read(), /3424000 bytes/);
  await assert.rejects(projects.readSource('fixture'), { code: 'LIMIT' });
  await writeFile(join(files, tail), '//a');
  const finished = await projects.finishTurn('fixture', overflow.turnId, signal);
  assert.equal(finished.untrackedNativeEdit, true);
  assert.deepEqual(finished.changes, []);
  await assert.rejects(projects.undoTurn('fixture', overflow.turnId, signal), /outside Jenzi's tracking/);
});

test('an engine edit with no usable receipt still lands as a restorable history entry from the real file changes', async t => {
  const { files, projects, signal } = await budgetFixture(t);
  const file = 'core/engine.ts';
  await writeFile(join(files, file), 'export const v = 1;');
  const before = await projects.readSource('fixture');
  const turn = projects.beginTurn('fixture', before, await realpath(files));
  // The engine reports success without naming a path, then the bytes change on disk.
  turn.observeNativeTool({ type: 'tool_use', id: 'blind', name: 'apply_patch', input: {} });
  await writeFile(join(files, file), 'export const v = 2;');
  turn.observeNativeTool({ type: 'tool_result', toolUseId: 'blind', isError: false });
  const finished = await projects.finishTurn('fixture', turn.turnId, signal);
  assert.equal(finished.untrackedNativeEdit, undefined, 'a diffable edit must not be marked untracked');
  assert.deepEqual(finished.changes, [{ path: file, before: 'export const v = 1;', after: 'export const v = 2;', unverified: true }]);
  const undone = await projects.undoTurn('fixture', turn.turnId, signal, undefined, paths => paths.includes(file));
  assert.equal(undone.conflicts.length, 0);
  assert.equal(await readFile(join(files, file), 'utf8'), 'export const v = 1;');
});

test('an undo that restored the files is not reported as failed when only its history cannot be saved', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'jenzi-undo-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const journal = join(directory, 'turns.jsonl');
  const changes = [{ path: 'a.ts', before: 'old', after: 'new' }];
  await writeFile(journal, JSON.stringify({ turnId: 'turn', at: '', version: 2, changes }) + '\n');
  const source = { files: { 'a.ts': 'new' }, revision: { generation: 1 } };
  const turns = createTurnChanges(() => directory, 1000);
  const result = await turns.undo('app', 'turn', new AbortController().signal, async () => source, async () => {
    // A folder where the history file was makes only the history write fail.
    await rm(journal);
    await mkdir(join(journal, 'blocked'), { recursive: true });
    return source;
  });
  assert.equal(result.workspace, source);
  assert.match(result.warning, /files were restored/);
});

test('feature extraction checks the complete proposed tree before any preview or commit', async t => {
  const { files, projects, signal, builds } = await budgetFixture(t);
  const sources = Object.fromEntries(Array.from({ length: 54 }, (_, index) => ['core/' + index + '.ts', '//'.padEnd(64_000)]));
  await assert.rejects(projects.initializeFeature('fixture', files, { ...appFiles, ...sources }, signal), /3424000 bytes/);
  assert.equal(builds(), 0);
  assert.deepEqual(await readdir(join(files, 'core')), []);
});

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
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, fixtureOptions);
  const { id } = await f.call('apps.create', { name: 'Both web face without the SDK', platform: 'linked' });
  const built = await f.request('workspace.build', { id });
  assert.equal(built.ok, true, await built.clone().text());
  const view = await f.call('workspace.preview', { id });
  assert.equal(view.error, undefined, 'The Web face must not wait for the Expo SDK');
  assert.ok(view.artifact?.webUrl, 'The Web face has a preview');
  // The phone still runs from the Expo download, so Preview still says it is missing.
  assert.equal(view.needsExpoSdk, true);
  const tab = await f.page();
  await tab.goto(view.artifact.webUrl);
  await tab.getByText('Fieldnotes', { exact: true }).first().waitFor();
  const phone = await f.request('workspace.phone_preview', { id });
  assert.equal(phone.status, 400);
  assert.match((await phone.json()).error, /Download the Expo SDK/);
});

test('a Both web preview serves saved JPEG bytes and replaces them on rebuild', { timeout: 120_000 }, async t => {
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, fixtureOptions);
  const { id } = await f.call('apps.create', { name: 'Both with an image', platform: 'linked' });
  const path = 'assets/photo.jpg';
  const logo = 'web/assets/café logo.svg';
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="3" height="3"><rect width="3" height="3"/></svg>');
  const tab = await f.page();
  async function check(name) {
    const bytes = await readFile(new URL('./fixtures/' + name, import.meta.url));
    const { revision } = await f.call('workspace.read_source', { id });
    await f.call('workspace.write_files', { id, revision, assets: { [path]: bytes.toString('base64'), [logo]: svg.toString('base64') }, files: {
      'web/src/main.tsx': "import { createRoot } from 'react-dom/client'; import photo from '../../assets/photo.jpg'; import logo from '../assets/café logo.svg'; createRoot(document.getElementById('root')!).render(<><img src={photo} alt='Photo' /><img src={logo} alt='Logo' /></>);",
    } });
    const view = await f.call('workspace.preview', { id });
    assert.ok(view.artifact?.webUrl, view.error);
    const reply = await fetch(new URL(path, view.artifact.webUrl));
    assert.equal(reply.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await reply.arrayBuffer()), bytes);
    await tab.goto(view.artifact.webUrl);
    await tab.waitForFunction(() => document.querySelector('img[alt="Photo"]')?.naturalWidth === 2);
    await tab.waitForFunction(() => document.querySelector('img[alt="Logo"]')?.naturalWidth === 3);
    return view.artifact.webUrl;
  }
  assert.notEqual(await check('asset-red.jpg'), await check('asset-blue.jpg'));
});

// CI checks out full history. Read the exact reviewed starter bytes so dependency upgrades
// cannot silently change the old lockfiles this compatibility check exercises.
function earlierPins(commit) {
  return Object.fromEntries(['package.json', 'package-lock.json', 'mobile/tsconfig.json'].map(path => [
    path, execFileSync('git', ['show', commit + ':examples/linked-task-list/' + path], { cwd: import.meta.dirname, encoding: 'utf8' }),
  ]));
}

// Owner 12-10: Both apps made today in the core/ web/ mobile/ layout keep building after the starter's pins move on.
test('A Both app made with earlier pinned starter files still builds its Web face', { timeout: 180_000 }, async t => {
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, fixtureOptions);
  for (const commit of ['7fc3d8f', '2966482', '5db0922', 'f0b42d9']) {
    const pins = earlierPins(commit);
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
// c4cc14e does) builds from that download and says it is missing instead of failing on the import.
test('A Both web face that imports lucide-react waits for the Expo download', { timeout: 180_000 }, async t => {
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, fixtureOptions);
  const { id } = await f.call('apps.create', { name: 'Both with lucide icons', platform: 'linked' });
  const source = await f.call('workspace.read_source', { id });
  const app = source.files['web/src/App.tsx'].replace(/^import \{ Check, ClipboardList, NotebookPen, Plus \} from '\.\/ui\/icons\.tsx';$/m,
    "import { Check, ClipboardList, NotebookPen, Plus } from 'lucide-react';");
  assert.notEqual(app, source.files['web/src/App.tsx'], 'the starter imports its icons from ./ui/icons.tsx');
  await f.call('workspace.write_files', { id, revision: source.revision, files: { 'web/src/App.tsx': app } });
  const view = await f.call('workspace.preview', { id });
  assert.match(view.error ?? '', /Download the Expo SDK/, JSON.stringify(view).slice(0, 600));
  assert.equal(view.needsExpoSdk, true);
  assert.equal(view.needsExpoSdkToShow, true);
  const receipt = join(f.scratch, 'npm-installs');
  // Records each install and fails it: no network, and the panel then shows the failure.
  await writeFile(join(f.scratch, 'bin', 'npm'), `#!${process.execPath}
if (['ci', 'install'].includes(process.argv[2])) require('node:fs').appendFileSync(${JSON.stringify(receipt)}, 'run\\n');
process.exit(1);
`, { mode: 0o700 });
  // The Web face has nothing to show without the download, so looking at it starts it.
  const page = await f.page('/workspace?app=' + id + '&tab=preview');
  await page.getByRole('tab', { name: 'Web', exact: true, selected: true }).waitFor();
  await page.locator('.expo-download').getByRole('button', { name: 'Try again' }).waitFor();
  assert.equal(await readFile(receipt, 'utf8'), 'run\n');
});

test('Apps grid shows the same Web, Mobile and Both kinds as the sidebar, including a grown app', async t => {
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, fixtureOptions);
  const cases = [['Browser', 'react', 'Web'], ['Handset', 'expo', 'Mobile'], ['Paired', 'linked', 'Web and mobile'], ['Expanded', 'react', 'Web and mobile']];
  for (const [name, platform] of cases) {
    const { id } = await f.call('apps.create', { name, platform });
    if (name === 'Expanded') {
      const { revision } = await f.call('workspace.read_source', { id });
      await f.call('workspace.write_files', { id, revision, files: { 'web/src/main.jsx': "document.title = 'Hello';" } });
      await f.call('apps.add_face', { id, face: 'mobile' });
    }
  }
  const page = await f.page('/apps');
  const grid = page.getByRole('list', { name: 'Your apps' });
  await grid.waitFor();
  const labels = await Promise.all(cases.map(async ([name]) => {
    const text = await grid.getByRole('link', { name, exact: true }).innerText();
    return text.replace(name, '').trim();
  }));
  assert.deepEqual(labels, cases.map(([, , label]) => label));
});

test('a web-only view starts no Expo download; choosing Phone does', { timeout: 90_000 }, async t => {
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, fixtureOptions);
  const { id } = await f.call('apps.create', { name: 'Phone setup', platform: 'linked' });
  const receipt = join(f.scratch, 'npm-installs');
  // Records each install and fails it: no network, and the Phone face then shows the failure.
  await writeFile(join(f.scratch, 'bin', 'npm'), `#!${process.execPath}
if (['ci', 'install'].includes(process.argv[2])) require('node:fs').appendFileSync(${JSON.stringify(receipt)}, 'run\\n');
process.exit(1);
`, { mode: 0o700 });
  const page = await f.page('/apps');
  const downloads = [];
  page.on('request', request => {
    const body = request.url().endsWith('/api/tools/call') && request.method() === 'POST' && request.postDataJSON();
    if (body?.tool === 'workspace.expo_download') downloads.push(body.input.action);
  });
  await page.goto(new URL('/workspace?app=' + id + '&tab=preview', f.url).href);
  const web = page.locator('iframe[title="React web preview"]');
  const add = web.contentFrame().getByRole('button', { name: 'Add task' });
  await add.waitFor();
  await t.test('Web keeps enough height to show the complete form', async () => {
    const frame = await web.boundingBox();
    const button = await add.boundingBox();
    assert.ok(Math.min(frame.y + frame.height, page.viewportSize().height) - frame.y >= 400 && button.y + button.height <= Math.min(frame.y + frame.height, page.viewportSize().height),
      JSON.stringify({ frame, button }));
  });
  assert.deepEqual(downloads, []);
  assert.equal(await page.locator('.expo-download').count(), 0);
  await assert.rejects(readFile(receipt), { code: 'ENOENT' });
  await page.getByRole('tab', { name: 'Phone', exact: true }).click();
  await page.locator('.expo-download').getByRole('button', { name: 'Try again' }).waitFor();
  assert.equal(downloads[0], 'start');
  assert.equal(await readFile(receipt, 'utf8'), 'run\n');
});


test('a linked source archive installs the inbox from its root manifest and lock', async t => {
  const sdk = { 'expo-camera': '58.0.14', 'expo-router': '58.0.20', 'expo-font': '58.0.12', 'expo-dev-client': '58.0.22' };
  const { files, projects, signal } = await budgetFixture(t, {
    sharedRequirements: async names => Object.fromEntries(names.filter(name => name in sdk).map(name => [name, sdk[name]])),
  });
  const name = '@jini-ai/rn-app-modules';
  const pin = '0.1.1';
  await registryFixture(t, { packages: [
    { name, version: pin, dependencies: { '@jini-ai/core': '^0.7.31' } },
    { name: '@jini-ai/core', version: '0.7.46' },
    ...Object.entries(sdk).map(([name, version]) => ({ name, version })),
    ...['0.468.0', '0.499.0', '0.500.0'].map(version => ({ name: 'lucide-react', version })),
  ] });
  const saved = {
    'package.json': '{"name":"inbox-fixture","private":true,"dependencies":{"lucide-react":"0.468.0"}}',
    'package-lock.json': '{"name":"inbox-fixture","lockfileVersion":3,"packages":{"":{"name":"inbox-fixture"}}}',
    'mobile/package.json': '{"private":true,"main":"expo-router/entry"}',
    'mobile/app.json': '{"expo":{"plugins":[["expo-font",{}]]}}',
    'mobile/eas.json': '{"build":{"development":{"developmentClient":true}}}',
    'mobile/src/App.tsx': "import 'expo-camera'; export { NotificationsInboxView as default } from '@jini-ai/rn-app-modules/notifications';",
    'core/inbox/client.ts': "export { createNotificationsClient } from '@jini-ai/rn-app-modules/notifications/core';",
  };
  for (const [path, content] of Object.entries(saved)) {
    await mkdir(join(files, path, '..'), { recursive: true });
    await writeFile(join(files, path), content);
  }
  await mkdir(join(files, '..', 'deps'));
  await writeFile(join(files, '..', 'deps', 'package.json'), JSON.stringify({ dependencies: { [name]: pin, 'lucide-react': '0.500.0' } }));
  const archive = (await projects.readShippingSource('fixture', signal, 'source-zip')).files;
  assert.equal(JSON.parse(archive['package.json']).dependencies?.[name], pin);
  assert.equal(JSON.parse(archive['package.json']).dependencies['lucide-react'], '0.500.0');
  const lock = JSON.parse(archive['package-lock.json']).packages;
  assert.equal(lock[''].dependencies[name], pin);
  assert.equal(lock['node_modules/' + name].version, pin);
  assert.equal(lock['node_modules/lucide-react'].version, '0.500.0');
  assert.deepEqual(JSON.parse(archive['mobile/package.json']).dependencies, sdk);
  assert.deepEqual(lock.mobile.dependencies, sdk);
  assert.equal(lock['node_modules/@jini-ai/core'].version, '0.7.46');
  assert.equal(archive['core/inbox/client.ts'], saved['core/inbox/client.ts']);
  assert.equal(archive['mobile/src/App.tsx'], saved['mobile/src/App.tsx']);
  assert.equal(await readFile(join(files, 'package-lock.json'), 'utf8'), saved['package-lock.json']);
  await writeFile(join(files, 'package.json'), saved['package.json'].replace('0.468.0', '0.499.0'));
  const backup = (await projects.readShippingSource('fixture', signal, 'github-source')).files;
  assert.equal(JSON.parse(backup['package.json']).dependencies['lucide-react'], '0.499.0');
  assert.deepEqual(JSON.parse(backup['mobile/package.json']).dependencies, sdk);
  assert.equal(JSON.parse(backup['package-lock.json']).packages['node_modules/lucide-react'].version, '0.499.0');
});

test('linked source uses the installed graph offline and explains an omitted unresolved lock', async t => {
  const { files, projects, signal } = await budgetFixture(t);
  const { approved, requests, goOffline } = await registryFixture(t);
  const name = '@jenzi-fixture/label';
  const version = '1.2.3';
  const app = join(files, '..');
  await writeFile(join(files, 'package.json'), '{"name":"offline-fixture","private":true}');
  await writeFile(join(files, 'package-lock.json'), '{"lockfileVersion":3,"packages":{"":{}}}');
  await changePackages(app, { action: 'add', requests: [{ name, version }] }, approved, signal, undefined, async () => {});
  const before = requests.length;
  const archive = await projects.readShippingSource('fixture', signal, 'source-zip');
  assert.equal(JSON.parse(archive.files['package-lock.json']).packages['node_modules/' + name].version, version);
  assert.equal(requests.length, before, 'the installed graph must be sufficient');
  goOffline();
  await writeFile(join(app, 'deps/package.json'), JSON.stringify({ dependencies: { [name]: version, 'unavailable-fixture': '2.0.0' } }));
  for (const purpose of ['source-zip', 'github-source']) {
    const result = await projects.readShippingSource('fixture', signal, purpose);
    assert.equal(JSON.parse(result.files['package.json']).dependencies['unavailable-fixture'], '2.0.0', purpose);
    assert.equal(result.files['package-lock.json'], undefined, purpose);
    assert.ok(result.skipped.some(file => file.path === 'package-lock.json' && /npm install/i.test(file.reason)), purpose);
  }
});

test('linked ZIP and backup create a missing lock for the older layout', async t => {
  const { files, projects, signal } = await budgetFixture(t);
  const saved = {
    'package.json': '{"name":"older-fixture","private":true}',
    'apps/mobile/package.json': '{"name":"older-phone","main":"index.js"}',
    'apps/mobile/src/App.tsx': 'export default function App() { return null; }',
    'packages/core/model.ts': 'export const model = 1;',
  };
  for (const [path, text] of Object.entries(saved)) {
    await mkdir(join(files, path, '..'), { recursive: true });
    await writeFile(join(files, path), text);
  }
  for (const purpose of ['source-zip', 'github-source']) {
    const output = (await projects.readShippingSource('fixture', signal, purpose)).files;
    assert.equal(JSON.parse(output['package-lock.json']).packages[''].name, 'older-fixture', purpose);
    for (const [path, text] of Object.entries(saved)) assert.equal(output[path], text, purpose);
  }
  await assert.rejects(readFile(join(files, 'package-lock.json')), { code: 'ENOENT' });
});

test('saved text assets and face-local asset names are included byte for byte', async t => {
  const { files, projects, signal } = await budgetFixture(t);
  const entries = {
    'assets/logo.svg': Buffer.from('\ufeff<svg xmlns="http://www.w3.org/2000/svg"/>'),
    'assets/empty.json': Buffer.alloc(0),
    'web/assets/café au lait.jpg': Buffer.from([255, 216, 255, 217]),
    'mobile/assets/photo.jpg': Buffer.from([255, 216, 255, 217]),
  };
  for (const [path, bytes] of Object.entries(entries)) {
    await mkdir(join(files, path, '..'), { recursive: true });
    await writeFile(join(files, path), bytes);
  }
  const source = await projects.readOutputSource('fixture', signal);
  const archive = await projects.readShippingSource('fixture', signal, 'source-zip');
  for (const [path, bytes] of Object.entries(entries)) {
    assert.equal(source.assets[path]?.size, bytes.length, path);
    assert.deepEqual(Buffer.from(source.assetBytes[path]), bytes);
    assert.deepEqual(Buffer.from(archive.assetBytes[path]), bytes);
  }
});


test('both web publish kinds bundle an imported saved JPEG', async t => {
  const { files, projects, signal } = await budgetFixture(t, {}, { summary: async () => ({ platform: 'react' }) }, host =>
    bindWorkspacePreview(() => files, { sharedPackages: async () => ({}) }, host));
  const photo = Buffer.from([255, 216, 255, 217]);
  await mkdir(join(files, 'assets'));
  await mkdir(join(files, 'src'));
  await writeFile(join(files, 'assets/photo.jpg'), photo);
  await writeFile(join(files, 'src/main.jsx'), "import photo from '../assets/photo.jpg'; document.body.textContent = photo;");
  for (const kind of [true, 'assets']) {
    const published = await projects.readShippingSource('fixture', signal, kind);
    assert.match(published.html ?? published.assets?.script, /data:image\/jpeg;base64,\/9j\/2Q==/);
  }
});


test('assets-only saves, inspection and Code list the saved image', { timeout: 120_000 }, async t => {
  const f = await actionFixture(t, { ...fixtureOptions, selectFixtureModel: true });
  const { id } = await f.call('apps.create', { name: 'Asset list', platform: 'react' });
  const { revision } = await f.call('workspace.read_source', { id });
  await f.call('workspace.write_files', { id, revision, files: { 'web/src/main.jsx': "document.title = 'Saved';" } });
  const path = 'assets/photo.jpg';
  const toolId = 'workspace.write_files';
  const turn = await f.turn([{ toolId, input: { assets: { [path]: '/9j/2Q==' } } }], id);
  assert.deepEqual(toolOutput(turn.results[0], toolId).changed, [path]);
  const inspection = await f.turn([{ toolId: 'apps.inspect', input: { id }, read: true }], id);
  assert.deepEqual(toolOutput(inspection.results[0], 'apps.inspect').apps[0].assets, [{ path, size: 4 }]);
  const tab = await f.page('/workspace?app=' + id + '&tab=code');
  await tab.getByRole('treeitem', { name: 'assets', exact: true }).click();
  const row = tab.getByRole('treeitem', { name: 'photo.jpg', exact: true });
  assert.equal(await row.getAttribute('data-asset-size'), '4 bytes');
  await row.click();
  await tab.getByText('4 bytes', { exact: true }).waitFor();
});


test('more than 400 assets leave the 400-source-file allowance intact', async t => {
  const { files, projects, signal } = await budgetFixture(t);
  const assets = join(files, 'assets');
  await mkdir(assets);
  await Promise.all(Array.from({ length: 401 }, (_, index) => writeFile(join(assets, index + '.svg'), '<svg/>')));
  await writeFile(join(files, 'core/rules.ts'), 'export {};');
  const source = await projects.readSource('fixture', signal);
  assert.equal(Object.keys(source.assets).length, 401);
  assert.equal(source.files['core/rules.ts'], 'export {};');
});

test('an approved package replaces an earlier starter’s version, not one the owner wrote', () => {
  const files = version => ({
    'package.json': JSON.stringify({ dependencies: { 'lucide-react': version } }),
    'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: { 'lucide-react': '0.450.0' } } } }),
  });
  const pins = { 'lucide-react': '0.500.0' };
  assert.deepEqual(linkedPackageEdits(files('0.450.0'), pins), pins);
  assert.deepEqual(linkedPackageEdits(files('0.499.0'), pins), {});
});
