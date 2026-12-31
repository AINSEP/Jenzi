import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { openAppMedia } from '../server/app-media.ts';

test('Media returns a version that still works after reopening a file edited out of field order', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'media-details-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const app = randomUUID();
  await mkdir(join(profile, app));
  const library = await openAppMedia(profile, app);
  const id = '雪.txt';
  const upload = { filename: id, dataBase64: Buffer.from('Snow').toString('base64') };
  await library.write({ operation: 'upload', upload, patch: { credit: 'Studio' } });
  const edited = await library.write({ operation: 'update', id, patch: { alt: 'Winter' } });
  const reopened = await openAppMedia(profile, app);
  const [listed] = await reopened.list();
  assert.equal(listed.version, edited.version);
  const next = await reopened.write({ operation: 'update', id, patch: { title: 'Frost', expectedVersion: edited.version } });
  assert.equal(next.credit, 'Studio');
  assert.equal(next.alt, 'Winter');
  assert.equal(next.title, 'Frost');
  assert.notEqual(next.version, edited.version);
  await assert.rejects(library.write({ operation: 'update', id, patch: { title: 'Old', expectedVersion: edited.version } }),
    /file changed/);
  assert.deepEqual(await library.list(), [next]);
});
