import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createReactCheckpoints } from '../../../features/preview/src/server/react-checkpoints.ts';

test('restart restores a shown React frame with several inlined images', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'jenzi-images-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const app = randomUUID();
  const isId = id => id === app || id === frame.key;
  const frame = {
    key: randomUUID(), revision: 'a'.repeat(64),
    html: Array.from({ length: 3 }, () => '<img src="data:image/png;base64,' + randomBytes(2 * 1024 * 1024).toString('base64') + '">').join(''),
  };
  assert.ok(Buffer.byteLength(frame.html) > 8 * 1024 * 1024);
  const row = await createReactCheckpoints(profile, isId).stage(app, frame, {});
  assert.ok(row.bytes < 8 * 1024 * 1024);
  const restored = await createReactCheckpoints(profile, isId).restore({ [app]: row }, async id => id === app);
  assert.equal(restored.get(app)?.key, frame.key);
  assert.ok(restored.get(app)?.html === frame.html, 'The exact inlined images are restored');

  const wrongSize = { ...row, expandedBytes: row.expandedBytes - 1 };
  const rejected = await createReactCheckpoints(profile, isId).restore({ [app]: wrongSize }, async () => true);
  assert.deepEqual(rejected.get(app), { error: 'The saved React preview is unavailable.' });
});
