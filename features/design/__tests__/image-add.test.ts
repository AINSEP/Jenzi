import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { expect, test } from 'vitest';
import { maxReferenceBytes } from '../src/contract.ts';
import { createDesignTools, designCapabilities } from '../src/server/index.ts';

const appId = 'app-one';
// A 1x1 PNG, and the same bytes as the data URI that Stillwave-style asset modules export.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'design-image-'));
  await mkdir(join(dir, 'checkout'));
  await mkdir(join(dir, 'data', appId, 'files', 'core', 'art'), { recursive: true });
  await writeFile(join(dir, 'data', appId, 'app.json'), '{}');
  await writeFile(join(dir, 'data', appId, 'files', 'core', 'art', 'sun.png'), png);
  await writeFile(join(dir, 'data', appId, 'files', 'core', 'art', 'moon.js'),
    '// artwork\nexport default "data:image/png;base64,' + png.toString('base64') + '";\n');
  await writeFile(join(dir, 'data', appId, 'files', 'core', 'art', 'notes.txt'), 'no picture here');
  await symlink(dir, join(dir, 'data', appId, 'files', 'core', 'escape'));
  const tools = createDesignTools(join(dir, 'data'), {
    checkout: join(dir, 'checkout'), isId: value => /^[a-z0-9-]+$/.test(value), designPath: (app, board) => `/design?app=${app}&board=${board}`,
    trashRecord: (() => { throw new Error('unused'); }) as never, loadSampleBoard: async () => ({ screens: [], sketch: [] }), sampleBoardTitle: 'Sample',
    reverseChanges: () => ({ conflicts: [], patch: {}, needsDelete: [] }),
  });
  const signal = new AbortController().signal;
  const board = await tools.dispatch('design.board.create', appId, { title: 'Art' }, signal) as { id: string };
  return { tools, signal, boardId: board.id };
}

test('design.image.add is an agent tool that takes an app file path, not image bytes', () => {
  const tool = designCapabilities['design.image.add'];
  expect(tool.risk).toBe('write');
  expect(Object.keys(tool.properties).sort()).toEqual(['boardId', 'name', 'path']);
  expect(tool.required).toEqual(['boardId', 'path']);
});

test('adds a real image file and a data-URI module to the board as reference images', async () => {
  const { tools, signal, boardId } = await setup();
  const file = await tools.dispatch('design.image.add', appId, { boardId, path: 'core/art/sun.png' }, signal) as { id: string; name: string; width: number };
  const module = await tools.dispatch('design.image.add', appId, { boardId, path: 'core/art/moon.js', name: 'Moon' }, signal) as { id: string; name: string };
  expect(file).toMatchObject({ name: 'sun.png', width: 1 });
  expect(module.name).toBe('Moon');
  const opened = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { assets: { id: string }[] };
  expect(opened.assets.map(asset => asset.id)).toEqual([file.id, module.id]);
});

test('refuses paths outside the app files and files without a picture', async () => {
  const { tools, signal, boardId } = await setup();
  for (const path of ['../app.json', '/etc/hosts', 'core/escape/data/app-one/app.json', 'core/art/notes.txt', 'core/art/missing.png']) {
    await expect(tools.dispatch('design.image.add', appId, { boardId, path }, signal)).rejects.toThrow();
  }
});

test('refuses an oversized streamed reference upload before its body ends', async () => {
  const { tools, signal, boardId } = await setup();
  const upload = new PassThrough();
  try {
    const adding = tools.assets.add(appId, boardId, 'Oversized', upload, signal);
    upload.write(Buffer.alloc(maxReferenceBytes));
    upload.write(Buffer.from([0]));
    await expect(adding).rejects.toThrow('The payload is too large.');
    expect(upload.destroyed).toBe(false);
  } finally {
    upload.destroy();
  }
});

test('a board keeps taking reference images past twenty', async () => {
  const { tools, signal, boardId } = await setup();
  for (let index = 0; index < 21; index++) await tools.dispatch('design.image.add', appId, { boardId, path: 'core/art/sun.png' }, signal);
  const opened = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { assets: unknown[] };
  expect(opened.assets).toHaveLength(21);
});

test('a board keeps taking sketch marks past two hundred and fifty', async () => {
  const { tools, signal, boardId } = await setup();
  for (let index = 0; index < 251; index++) await tools.dispatch('design.sketch.add', appId, { boardId, kind: 'note', x: index, y: 0 }, signal);
  const opened = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { sketch: unknown[] };
  expect(opened.sketch).toHaveLength(251);
});
