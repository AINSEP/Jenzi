import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

const read = { toolId: 'workspace.read', input: { includeRevision: true }, read: true };
const write = files => ({ toolId: 'workspace.write_files', input: { files } });
const cases = [
  ['web/index.html', '<!doctype html><html><head><title>Notebook</title></head><body><div id="root"></div>' +
    '<script type="module" src="/src/main.tsx"></script></body></html>\n'],
  ['__tests__/unit/core/streaks.test.ts', [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { streak } from '../../../core/streaks.ts';",
    "test('empty streak', () => assert.equal(streak([]), 0));",
  ].join('\n')],
  ['__tests__/unit/room/rules.test.ts', [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { streak } from '../../../core/streaks.ts';",
    "import { days } from './support.ts';",
    "test('two days', () => assert.equal(streak(days), 2));",
  ].join('\n'), { '__tests__/unit/room/support.ts': 'export const days: number[] = [1, 2];\n' }],
  ['server/worker.ts', [
    "import { streak } from '../core/streaks.ts';",
    'export default { fetch(_request: Request) { return Response.json({ total: streak([]) }); } };',
  ].join('\n')],
  ['server/index.ts', [
    "import { createServer } from 'node:http';",
    "import { streak } from '../core/streaks.ts';",
    'export function server() {',
    '  return createServer((_request, response) => response.end(String(streak([]))));',
    '}',
  ].join('\n')],
];

for (const [path, content, support] of cases) {
  test('a newly bound Both app saves ' + path + ' through the checked writer and the app chat reads it',
    { timeout: 120_000 }, async t => {
      useFixturePorts(t, '5790-5799');
      const fx = await actionFixture(t, { sandbox: true, previewListeners: true, selectFixtureModel: true,
        scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
      const sibling = await fx.call('apps.create', { name: 'Unrelated app' });
      const siblingBefore = await fx.call('workspace.read_source', { id: sibling.id });
      const files = {
        'core/streaks.ts': 'export const streak = (days: number[]) => days.length;\n',
        'web/src/App.tsx': 'export function App() { return <h1>Notebook</h1>; }\n',
        ...support,
        [path]: content,
      };
      const tab = await browserTab(fx);
      const { results } = await fx.send(tab, [
        { toolId: 'apps.create', input: { name: 'Notebook', platform: 'linked' } },
        read, write(files), read,
      ], 'Create a Web and Mobile notebook. Save the reviewed batch in this app.');
      const { id } = toolOutput(results[0], 'apps.create');
      const initial = toolOutput(results[1], read.toolId);
      assert.equal(initial.id, id);
      const commit = toolOutput(results[2], 'workspace.write_files');
      const after = toolOutput(results[3], read.toolId);
      assert.equal(after.id, id);
      assert.equal(commit.revision, after.revision.revisionId);
      assert.notEqual(commit.revision, initial.revision.revisionId);
      const saved = await fx.call('workspace.read_source', { id });
      assert.deepEqual(saved.revision, after.revision);
      for (const [file, text] of Object.entries({ ...support, [path]: content })) {
        assert.ok(commit.changed.includes(file));
        assert.ok(after.files.includes(file));
        assert.equal(saved.files[file], text);
        assert.equal(await readFile(join(fx.profile, id, 'files', file), 'utf8'), text);
        assert.equal(saved.files['core/' + file], undefined);
      }
      assert.deepEqual(await fx.call('workspace.read_source', { id: sibling.id }), siblingBefore);
      const stale = await fx.request('workspace.write_files', { id, revision: initial.revision,
        files: { [path]: content + '\n' } });
      assert.ok(stale.status === 400 || stale.status === 409);
      assert.match((await stale.json()).error, /stale|revision|changed|reload|refresh/i);
      const readPath = { toolId: 'workspace.read', input: { path }, read: true };
      const { results: [fromApp] } = await fx.turn([readPath], id);
      assert.equal(toolOutput(fromApp, readPath.toolId).content, content);
      assert.deepEqual((await fx.call('workspace.read_source', { id })).revision, after.revision);
    });
}

test('the checked writer keeps server credentials, package locks and test traversal out of a mixed batch', async t => {
  const fx = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await fx.call('apps.create', { name: 'Safety', platform: 'linked' });
  const before = await fx.call('workspace.read_source', { id });
  for (const path of ['server/.env', 'server/node_modules/dep/index.js', 'server/../package.json', '__tests__/unit/../../package.json',
    'mobile/package.json', 'package-lock.json']) {
    const response = await fx.request('workspace.write_files', { id, revision: before.revision,
      files: { 'core/should-not-be-saved.ts': 'export {};', [path]: '{}' } });
    assert.equal(response.status, 400, path);
  }
  assert.deepEqual(await fx.call('workspace.read_source', { id }), before);
});
