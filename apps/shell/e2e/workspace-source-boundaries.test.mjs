import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

async function workspace(t, platform, selectFixtureModel = false) {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel });
  const { id } = await fx.call('apps.create', { name: 'Source fixture', platform });
  const read = () => fx.call('workspace.read_source', { id });
  const write = async files => fx.call('workspace.write_files', { id, files, revision: (await read()).revision });
  const edit = async (path, content) => fx.call('workspace.save_file', { id, path, content, revision: (await read()).revision });
  return { fx, id, read, write, edit, root: join(fx.profile, id, 'files') };
}

const route = 'mobile/app/(tabs)/[id].tsx';
const screen = 'export default function Screen() { return null; }';
const classic = { 'mobile/src/App.tsx': screen, 'core/hooks.ts': 'export {};' };

test('an Expo Router entry saves without starter App.tsx or a placeholder hook', async t => {
  const { write, read, edit } = await workspace(t, 'expo');
  const manifest = JSON.stringify({ name: 'routes', main: 'expo-router/entry', private: true });
  const saved = await write({ 'mobile/package.json': manifest, 'mobile/app/index.tsx': screen, [route]: screen });
  await edit(route, screen + '\n// updated');
  const { files, revision } = await read();
  assert.notEqual(revision.revisionId, saved.revision.revisionId);
  assert.equal(files['mobile/package.json'], manifest);
  assert.equal(files[route], screen + '\n// updated');
  assert.equal(files['mobile/src/App.tsx'], undefined);
  assert.equal(files['core/hooks.ts'], undefined);
});

test('a classic Expo entry needs no unused hooks file', async t => {
  const { write, read } = await workspace(t, 'expo');
  await write({ 'mobile/src/App.tsx': screen });
  const { files } = await read();
  assert.equal(files['mobile/src/App.tsx'], screen);
  assert.equal(files['core/hooks.ts'], undefined);
});

test('Check code reports type errors in saved Expo Router paths', { timeout: 90_000 }, async t => {
  const { fx, id, write } = await workspace(t, 'expo');
  const saved = await write({ ...classic, [route]: 'export const count: number = "not a number";\n' + screen });
  const result = await fx.call('workspace.check_code', { id, revision: saved.revision });
  assert.equal(result.revision, saved.revision.revisionId);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes(route + ':1 error TS2322'), result.output);
});

test('Run tests stages saved route groups and dynamic paths intact after approval', { timeout: 90_000 }, async t => {
  const { fx, id, write, root } = await workspace(t, 'expo', true);
  const fallback = 'mobile/app/+not-found.tsx';
  await write({ ...classic, [route]: screen, [fallback]: screen });
  await writeFile(join(root, '__tests__/unit/routes.test.mjs'), [
    "import assert from 'node:assert/strict';",
    "import { readFileSync } from 'node:fs';",
    `assert.equal(readFileSync('${route}', 'utf8'), ${JSON.stringify(screen)});`,
    `assert.equal(readFileSync('${fallback}', 'utf8'), ${JSON.stringify(screen)});`,
  ].join('\n'));
  const toolId = 'workspace.run_tests';
  const outcome = await fx.turn([{ toolId, input: {} }], id, { onApproval: ({ html }) => {
    assert.match(html, /routes\.test\.mjs/);
    return 'approve';
  } });
  assert.equal(outcome.approvals, 1);
  const result = toolOutput(outcome.results[0], toolId);
  assert.equal(result.status, 'passed', result.message);
});

for (const [path, body] of [
  ['src/Card.vue', '<template><p>Card</p></template>'],
  ['src/helpers.mjs', 'export const count = 1;'],
  ['src/' + 'segment'.repeat(21) + '.ts', 'export const tag = 1;'],
]) {
  test('a Vue editor can read and resave a portable source file ' + path, async t => {
    const { root, read, edit } = await workspace(t, 'vue');
    await writeFile(join(root, path), body);
    const before = await read();
    assert.equal(before.files[path], body);
    const updated = await edit(path, body + '\n');
    assert.notEqual(updated.revision.revisionId, before.revision.revisionId);
    assert.equal((await read()).files[path], body + '\n');
  });
}

test('linked app metadata can be edited without unlocking its dependency manifests', async t => {
  const { read, edit } = await workspace(t, 'linked');
  const before = await read();
  const config = JSON.parse(before.files['mobile/app.json']);
  config.expo.scheme = 'fixture-notes';
  await edit('mobile/app.json', JSON.stringify(config));
  const { files } = await read();
  assert.deepEqual(JSON.parse(files['mobile/app.json']), config);
  await assert.rejects(edit('mobile/package.json', '{"name":"replace-dependencies"}'));
  assert.deepEqual((await read()).files, files);
});
