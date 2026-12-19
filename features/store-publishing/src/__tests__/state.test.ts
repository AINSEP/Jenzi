import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { stores } from '../index.ts';
import { storePaths } from '../server/paths.ts';
import { storeState } from '../server/state.ts';

test('two apps and two independently versioned plugins have four CAS files outside source', async t => {
  const root = await mkdtemp(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'store-state-'));
  t.onTestFinished(() => rm(root, { force: true, recursive: true }));
  const paths = new Set();
  for (const appId of [randomUUID(), randomUUID()]) {
    const location = join(root, appId);
    await mkdir(location);
    for (const store of stores) {
      const state = storeState(location, { appId, store });
      const { filePath, memory } = await storePaths(location, store);
      assert.equal(filePath, join(location, store, 'data', 'store-state.json'));
      paths.add(filePath);
      await memory.writeNote({ entryPath: 'note.md', text: store });
      assert.equal(await memory.read({ kind: 'notes', entryPath: 'note.md' }), store);
      const initial = await state.read();
      const race = await Promise.allSettled([0, 1].map(() => state.locked(async (_, save) => save(initial))));
      assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
      assert.equal((await state.read()).stateRevision, 1);
      const { firstConsoleUpload, ...old } = initial;
      await writeFile(filePath, JSON.stringify({ ...old, schemaVersion: 1 }));
      const migrated = await state.read();
      assert.equal(migrated.schemaVersion, 2);
      assert.equal(migrated.firstConsoleUpload, firstConsoleUpload);
      assert.deepEqual(JSON.parse(await readFile(filePath, 'utf8')), migrated);
      for (const version of ['0.1.1', '0.1.0'] as const) {
        await state.locked((current, save) => save({ ...current, plugin: { version, digest: 'a'.repeat(64) } }));
        assert.equal((await state.read()).plugin?.version, version);
      }
      const saved = await readFile(filePath, 'utf8');
      for (const field of ['secret', 'testerEmail', 'browserRef', 'cookie', 'screenshot', 'signedUrl']) {
        await assert.rejects(state.locked((current, save) => save({ ...current, [field]: 'sensitive' })));
        assert.equal(await readFile(filePath, 'utf8'), saved);
      }
      await writeFile(filePath, JSON.stringify({ ...migrated, schemaVersion: 3 }));
      await assert.rejects(state.read());
      assert.equal(JSON.parse(await readFile(filePath, 'utf8')).schemaVersion, 3);
      await writeFile(filePath, JSON.stringify({ ...migrated, cookie: 'private' }));
      await assert.rejects(state.read());
    }
  }
  assert.equal(paths.size, 4);
  const app = join(root, randomUUID());
  await mkdir(app);
  await symlink(root, join(app, stores[0]));
  await assert.rejects(storePaths(app, stores[0]));
});
