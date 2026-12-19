import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { createGuardedFileReader, createNodeGuardedReaderFilesystem, withFileLock,
  writeFileAtomicAsync, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { openFileTreeProject } from '@jini-ai/vibecoding/node';
import { actionFixture } from './action-fixture.mjs';

const filesystem = {
  createReader: (input, options) => createGuardedFileReader({ ...input, filesystem: createNodeGuardedReaderFilesystem({}) }, options),
  withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync,
};

test('a previous editor save survives project close and shell restart and restores the original files', async t => {
  const f = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id } = await f.call('apps.create', { name: 'Saved revisions', platform: 'vue' });
  const read = () => f.call('workspace.read_source', { id });
  const path = 'src/main.js';
  const root = join(f.profile, id, 'files');
  const stateDir = join(f.profile, id, 'history');
  const manifests = join(stateDir, 'manifests');
  const save = (revision, content) => f.call('workspace.save_file', { id, revision, path, content });
  const initial = await read();
  const first = await save(initial.revision, 'export const title = "First version";\n');
  const previous = first.revision.revisionId + '.json';
  const manifest = await readFile(join(manifests, previous), 'utf8');
  const entry = JSON.parse(manifest).files.find(file => file.path === path);
  assert.equal(await readFile(join(stateDir, 'objects', entry.hash), 'utf8'), first.files[path]);

  const second = await save(first.revision, 'export const title = "Second version";\n');
  assert.notEqual(second.revision.revisionId, first.revision.revisionId);
  const afterSave = await readdir(manifests);
  assert.ok(afterSave.includes(second.revision.revisionId + '.json'));
  await f.restartShell();
  assert.deepEqual((await read()).files, second.files);
  const afterRestart = await readdir(manifests);
  t.diagnostic(JSON.stringify({ priorAfterSave: afterSave.includes(previous), priorAfterRestart: afterRestart.includes(previous),
    manifestsAfterSave: afterSave.length, manifestsAfterRestart: afterRestart.length }));

  // Jenzi has no owner-facing restore-by-ID tool. Reopen this same fixture using
  // the installed Jini adapter, without supplying a backup or rewriting the tree.
  const project = await openFileTreeProject({ root, stateDir, filesystem,
    policy: { allows: ({ relativePath }) => Object.hasOwn(initial.files, relativePath) },
  }, { historyLimit: 10 });
  try {
    assert.equal((await project.getRevision()).revisionId, second.revision.revisionId);
    const restored = await project.restore({ snapshot: { revisionId: first.revision.revisionId } });
    assert.equal(restored.revisionId, first.revision.revisionId);
    assert.ok(restored.generation > second.revision.generation);
  } finally { await project.close(); }
  assert.ok(afterSave.includes(previous), 'The next editor save discarded the previous manifest');
  assert.ok(afterRestart.includes(previous), 'The restarted shell discarded the previous manifest');
  assert.equal(await readFile(join(manifests, previous), 'utf8'), manifest);
  assert.equal(await readFile(join(root, path), 'utf8'), first.files[path]);
  assert.deepEqual((await read()).files, first.files);
});

test('close retains distinct prior saves across reopens and collects expired manifests and unshared blobs', async t => {
  const f = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const root = join(f.scratch, 'history-files');
  const stateDir = join(f.scratch, 'history-store');
  const file = join(root, 'entry.txt');
  const pointer = join(stateDir, 'current.json');
  await mkdir(root);
  await writeFile(file, 'first');
  async function reopen(use, historyLimit = 2) {
    const project = await openFileTreeProject({ root, stateDir, filesystem,
      policy: { allows: ({ relativePath }) => relativePath === 'entry.txt' },
    }, { historyLimit });
    try { return await use(project); } finally { await project.close(); }
  }
  function save(content) {
    return reopen(async project => {
      const result = await project.applyTurn({ expectedRevision: await project.getRevision(),
        changes: [{ op: 'replace', id: 'entry.txt', content }] });
      assert.equal(result.status, 'committed');
      return result.revision;
    });
  }
  async function retained(revisions, contents) {
    const manifests = revisions.map(({ revisionId }) => revisionId + '.json');
    const blobs = contents.map(content => createHash('sha256').update(content).digest('hex'));
    assert.deepEqual((await readdir(join(stateDir, 'manifests'))).sort(), manifests.sort());
    assert.deepEqual((await readdir(join(stateDir, 'objects'))).sort(), blobs.sort());
  }

  const first = await reopen(project => project.getRevision());
  // Simulate an existing v1 project without history metadata before the first edit.
  const legacy = JSON.parse(await readFile(pointer, 'utf8'));
  delete legacy.prior;
  await writeFile(pointer, JSON.stringify(legacy));
  const second = await save('second');
  const third = await save('third');
  const repeated = await save('second');
  assert.equal(repeated.revisionId, second.revisionId);
  assert.ok(repeated.generation > third.generation);
  await retained([first, second, third], ['first', 'second', 'third']);

  const fourth = await save('fourth');
  await retained([second, third, fourth], ['second', 'third', 'fourth']);
  const restored = await reopen(async project => {
    assert.deepEqual(await project.getRevision(), fourth);
    await assert.rejects(project.restore({ snapshot: { revisionId: first.revisionId } }), { code: 'SNAPSHOT_EXPIRED' });
    assert.equal(await readFile(file, 'utf8'), 'fourth');
    const result = await project.restore({ snapshot: { revisionId: third.revisionId } });
    assert.equal(result.revisionId, third.revisionId);
    assert.deepEqual(Object.keys(result).sort(), ['generation', 'revisionId']);
    await project.history.undo();
    assert.equal(await readFile(file, 'utf8'), 'fourth');
    await project.history.redo();
    assert.equal(await readFile(file, 'utf8'), 'third');
    return project.getRevision();
  });
  // Reducing the limit alone must not manufacture an edit or leave dead pins.
  assert.deepEqual(await reopen(project => project.getRevision(), 1), restored);
  await retained([third, fourth], ['third', 'fourth']);
  assert.deepEqual(await reopen(project => project.getRevision()), restored);
  await retained([third, fourth], ['third', 'fourth']);
});
