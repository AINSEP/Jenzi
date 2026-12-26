import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { appMediaLibrary } from '../server/composition/app-media.ts';

test('saved media stays readable when JSON escaping expands the metadata', async () => {
  const root = await mkdtemp(join(tmpdir(), 'library-'));
  try {
    const library = appMediaLibrary(root);
    const { id } = await library.upload({
      filename: 'sample.gif', contentType: 'image/gif',
      dataBase64: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    });
    const field = '\u001f'.repeat(1000);
    await library.update(id, { caption: field + field, description: field + field });
    const saved = await library.update(id, { alt: field, credit: field });
    expect(await appMediaLibrary(root).list()).toEqual([saved]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
