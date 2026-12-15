import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isLinkedScaffold, isLinkedSourcePath } from '@jenzi/preview/server';
import { createProjects } from '../server/projects.ts';
import { workspaceScaffold } from '../server/composition/slices/apps.ts';
import { appFiles, expoDependencies } from '../server/starter.ts';
import { useFixturePorts } from './sandbox-shell.mjs';

const { actionFixture } = await import('./action-fixture.mjs');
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

test('only the generated root lock has a larger workspace read budget', async t => {
  const app = await mkdtemp(join(tmpdir(), 'jenzi-linked-budget-'));
  const files = join(app, 'files');
  const projects = createProjects({ scaffold: workspaceScaffold, location: () => app, root: async () => files, summary: async () => ({ platform: 'linked' }) },
    () => ({ isLinkedScaffold, isLinkedSourcePath, pendingBuilds: () => [], close: async () => {} }), () => {});
  t.after(async () => {
    try { await projects.close(); }
    finally { await rm(app, { recursive: true, force: true }); }
  });
  await mkdir(join(files, 'core'), { recursive: true });
  const lock = await readFile(new URL('../../../examples/linked-task-list/package-lock.json', import.meta.url), 'utf8');
  const path = join(files, 'package-lock.json');
  const read = () => projects.readWorkspace('fixture', new AbortController().signal);
  await writeFile(path, lock);
  assert.equal((await read()).files['package-lock.json'], lock);
  assert.equal((await projects.readSource('fixture')).files['package-lock.json'], lock);
  await writeFile(path, ' '.repeat(416_001));
  await assert.rejects(read(), { code: 'too_large', message: /package-lock\.json.*416000-byte/ });
  await writeFile(path, lock);
  await writeFile(join(files, 'core/logic.ts'), ' '.repeat(64_001));
  await assert.rejects(read(), { code: 'too_large', message: /core\/logic\.ts.*64000-byte/ });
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
  // The phone still runs from the approved Expo download, so Preview keeps offering its approval card.
  assert.equal(view.needsExpoSdk, true);
  const tab = await f.page();
  await tab.goto(view.artifact.webUrl);
  await tab.getByText('Fieldnotes', { exact: true }).first().waitFor();
  const phone = await f.request('workspace.phone_preview', { id });
  assert.equal(phone.status, 400);
  assert.match((await phone.json()).error, /approval card/);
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
  for (const commit of ['7fc3d8f', 'c4cc14e', '1bf12ba', 'e467e8f', '5b13100', '2966482']) {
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
// c4cc14e does) builds from that download and waits for its approval card instead of failing.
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
  assert.match(view.error ?? '', /approval card/, JSON.stringify(view).slice(0, 600));
  assert.match((await f.call('workspace.expo_offer', { id })).html, /build the web page/i);
  assert.equal(view.needsExpoSdk, true);
});

test('Apps grid shows the same Web, Mobile and Both kinds as the sidebar, including a grown app', async t => {
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, fixtureOptions);
  const cases = [['Browser', 'react', 'Web'], ['Handset', 'expo', 'Mobile'], ['Paired', 'linked', 'Both'], ['Expanded', 'react', 'Both']];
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

test('A running Web face leaves room for the task form while offering the Phone download', { timeout: 90_000 }, async t => {
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, fixtureOptions);
  const { id } = await f.call('apps.create', { name: 'Phone setup', platform: 'linked' });
  const page = await f.page('/workspace?app=' + id + '&tab=preview');
  const web = page.locator('iframe[title="React web preview"]');
  const add = web.contentFrame().getByRole('button', { name: 'Add task' });
  await add.waitFor();
  await page.locator('.expo-download-approval').waitFor();
  await t.test('Web keeps enough height to show the complete form', async () => {
    const frame = await web.boundingBox();
    const button = await add.boundingBox();
    assert.ok(Math.min(frame.y + frame.height, page.viewportSize().height) - frame.y >= 400 && button.y + button.height <= Math.min(frame.y + frame.height, page.viewportSize().height),
      JSON.stringify({ frame, button }));
  });
  await t.test('the approval explains that only Phone needs the download', async () => {
    await page.getByRole('tab', { name: 'Phone', exact: true }).click();
    const card = page.frameLocator('iframe[title="Expo download approval"]');
    await card.getByRole('button', { name: 'Download once' }).waitFor();
    const copy = await card.locator('body').innerText();
    assert.match(copy, /only (?:the )?phone/i);
    assert.doesNotMatch(copy, /build the web page/i);
  });
});
