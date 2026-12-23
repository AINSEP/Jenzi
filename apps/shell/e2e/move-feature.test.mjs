import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const toolId = 'apps.move_feature';
const rules = "export const title = 'Stillwave nightly mix';";
const web = `import { title } from '../../core/mix';
export default function App() { return <h1>{title}</h1>; }`;
const mobile = `import { Text } from 'react-native';
import { title } from '../../core/mix';
export default function App() { return <Text>{title}</Text>; }`;
const files = [
  { from: 'src/mix.ts', path: 'core/mix.ts' },
  { from: 'src/Player.jsx', path: 'web/src/App.jsx', content: web },
  { from: 'src/Player.jsx', path: 'mobile/src/App.tsx', content: mobile },
];

// Replay the legacy "My app" layout without reading the owner's actual projects.
async function stillwave(t) {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'My app', platform: 'react' });
  const root = join(fx.profile, id, 'files');
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'src/mix.ts'), rules);
  await writeFile(join(root, 'src/Player.jsx'), web.replace('../../core/mix', './mix'));
  await writeFile(join(root, 'src/main.jsx'), "import Player from './Player'; console.log(Player);");
  await writeFile(join(root, 'src/calendar.ts'), "export const unrelated = 'calendar only';");
  await writeFile(join(root, 'package.json'), '{"name":"legacy-only"}');
  const original = await fx.call('workspace.read_source', { id });
  const input = { id, revision: original.revision, name: 'Stillwave', files };
  return { fx, id, original, input };
}

test('Stillwave extraction creates one independent Both app and keeps the old workspace bound', { timeout: 90_000 }, async t => {
  const { fx, id, original, input } = await stillwave(t);
  const read = { toolId: 'workspace.read', input: { includeRevision: true }, read: true };
  const move = { toolId, input: { ...input, id: '$step0.id', revision: '$step0.revision' } };
  const { results } = await fx.turn([read, move, read], id);
  const before = toolOutput(results[0], read.toolId);
  assert.equal(before.id, id);
  assert.deepEqual(before.revision, original.revision);
  const created = toolOutput(results[1], toolId);
  assert.deepEqual(toolOutput(results[2], read.toolId), before);
  assert.notEqual(created.id, id);
  assert.equal(created.sourceUnchanged, true);
  assert.match(created.guidance, /renders real native UI from React/);
  assert.match(created.guidance, /Before picking any UI component, check/);
  const apps = await fx.call('apps.list', {});
  assert.deepEqual(apps.map(app => app.id).sort(), [id, created.id].sort());
  const destination = apps.find(app => app.id === created.id);
  assert.equal(destination.name, 'Stillwave');
  assert.deepEqual(destination.faces, { web: true, mobile: true });
  const saved = await fx.call('workspace.read_source', { id: created.id });
  assert.equal(saved.files['core/mix.ts'], rules);
  assert.equal(saved.files['web/src/App.jsx'], web);
  assert.equal(saved.files['mobile/src/App.tsx'], mobile);
  assert.ok(JSON.parse(saved.files['package.json']).dependencies.expo);
  assert.doesNotMatch(JSON.stringify(saved.files), /calendar only|legacy-only/);
  assert.deepEqual(Object.keys(saved.files).filter(path => path.startsWith('src/')), []);
  const view = await fx.call('workspace.preview', { id: created.id });
  assert.ok(view.artifact?.html.includes('Stillwave nightly mix'));
  assert.deepEqual(await fx.call('workspace.read_source', { id }), original);
  proveTool(t, toolId, 'workspace');
});

test('both extracted faces can use the same unchanged platform-neutral rule with a .tsx extension', async t => {
  const { fx, id, original, input } = await stillwave(t);
  const mappings = [{ ...files[0], path: 'core/mix.tsx' }, files[1], files[2]];
  const { results } = await fx.turn([{ toolId, input: { ...input, files: mappings } }], id);
  const created = toolOutput(results[0], toolId);
  assert.notEqual(created.id, id);
  const { files: extracted } = await fx.call('workspace.read_source', { id: created.id });
  assert.equal(extracted['core/mix.tsx'], original.files['src/mix.ts']);
  assert.equal(extracted['web/src/App.jsx'], web);
  assert.equal(extracted['mobile/src/App.tsx'], mobile);
  assert.doesNotMatch(JSON.stringify(extracted), /calendar only/);
  assert.deepEqual(await fx.call('workspace.read_source', { id }), original);
});

test('a failed extraction never publishes a partial app or edits the source', { timeout: 90_000 }, async t => {
  const { fx, id, original, input } = await stillwave(t);
  const requests = [
    { id: '00000000-0000-0000-0000-000000000000' },
    { revision: { ...original.revision, generation: original.revision.generation + 1 } },
    ...['src/*', '../app.json', 'package.json', 'src/missing.ts'].map(from => ({ files: [{ ...files[0], from }, files[1]] })),
    { files: [...files, { ...files[0], path: 'web/src/../../private.ts' }] },
    { files: [...files, files[0]] },
    { files: [...files, { from: 'src/calendar.ts', path: 'core/calendar.ts' }] },
    { files: [files[1]] },
    { files: [files[0], { ...files[1], content: web.replace('../../core/mix', '../../core/missing') }] },
    // The virtual split is valid, but the real React compiler rejects this package after staging starts.
    { files: [files[0], { ...files[1], content: "import 'missing-feature-runtime';\n" + web }] },
  ];
  const { results } = await fx.turn(requests.map(change => ({ toolId, input: { ...input, ...change } })), id);
  assert.equal(results.length, requests.length);
  results.forEach((result, index) => assert.equal(result.isError, true, 'accepted unsafe extraction ' + index));
  assert.match(JSON.stringify(results.at(-1)), /Unsupported import: missing-feature-runtime/,
    'the staging failure must come from the managed web build');
  assert.deepEqual((await fx.call('apps.list', {})).map(app => app.id), [id]);
  assert.deepEqual((await readdir(fx.profile)).filter(name => /^[a-f0-9-]{36}$/.test(name)), [id],
    'failed staging left a private app directory behind');
  assert.deepEqual(await fx.call('workspace.read_source', { id }), original);
});


test('feature extraction copies the used JPEG and leaves the unused one in the source', { timeout: 90_000 }, async t => {
  const { fx, id, input } = await stillwave(t);
  const path = 'assets/photo.jpg';
  const photo = await readFile(new URL('./fixtures/asset-blue.jpg', import.meta.url));
  const root = join(fx.profile, id, 'files');
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, path), photo);
  await writeFile(join(root, 'assets/unused.jpg'), photo);
  const { revision } = await fx.call('workspace.read_source', { id });
  const content = "import photo from '../../assets/photo.jpg';\n" + web.replace('<h1>{title}</h1>', '<img src={photo} alt={title} />');
  const { results } = await fx.turn([{ toolId, input: { ...input, revision, files: [files[0], { ...files[1], content }] } }], id);
  const created = toolOutput(results[0], toolId);
  const saved = await fx.call('workspace.read_source', { id: created.id });
  assert.deepEqual(Object.keys(saved.assets), [path]);
  assert.deepEqual(await readFile(join(fx.profile, created.id, 'files', path)), photo);
});
