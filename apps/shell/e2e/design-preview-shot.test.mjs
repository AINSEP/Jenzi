import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { bindDesignTools } from '../server/composition/slices/trash.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSwQAAAAASUVORK5CYII=', 'base64');

test('design.preview.capture waits for the open preview and puts its screenshot on the board', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-preview-shot-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const id = randomUUID();
  await mkdir(join(scratch, id), { recursive: true });
  await writeFile(join(scratch, id, 'app.json'), '{}');
  const { dispatch, previewShots } = bindDesignTools(scratch);
  const signal = new AbortController().signal;
  const { id: boardId } = await dispatch('design.board.create', id, { title: 'Real screens' }, signal);
  await assert.rejects(dispatch('design.preview.capture', id, { boardId }, signal), /Open the Preview tab/);

  const viewId = randomUUID();
  await dispatch('design.preview.poll', id, { viewId }, signal);
  const pending = dispatch('design.preview.capture', id, { boardId, name: 'Home' }, signal);
  let work = null;
  while (!work) {
    work = await dispatch('design.preview.poll', id, { viewId }, signal);
    if (!work) await new Promise(done => setTimeout(done, 20));
  }
  await previewShots.complete(work.requestId, viewId, Readable.from([png]), signal);
  await pending;
  assert.deepEqual((await dispatch('design.board.open', id, { boardId }, signal)).assets.map(asset => asset.name), ['Home']);
});
