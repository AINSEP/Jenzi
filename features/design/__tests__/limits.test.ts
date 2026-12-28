import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, expect, test, vi } from 'vitest';
import type { PreviewShotWork } from '../src/contract.ts';
import { designAssets } from '../src/server/assets.ts';
import { createCaptures } from '../src/server/captures.ts';
import { createPreviewShots } from '../src/server/preview-shots.ts';
import { createBoardStore } from '../src/server/store.ts';

const appId = 'app-one';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const signal = new AbortController().signal;
/** A PNG header of one phone capture tile. */
const tile = Buffer.concat([png.subarray(0, 16), Buffer.from([0, 0, 1, 134, 0, 0, 3, 76]), png.subarray(24)]);

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'design-limits-'));
  await mkdir(join(dir, 'data', appId), { recursive: true });
  await mkdir(join(dir, 'checkout'));
  await writeFile(join(dir, 'data', appId, 'app.json'), '{}');
  const store = createBoardStore(join(dir, 'data'), { checkout: join(dir, 'checkout'), isId: value => /^[a-z0-9-]+$/.test(value),
    trashRecord: (() => { throw new Error('unused'); }) as never });
  const board = await store.create(appId, 'Limits');
  return { store, boardId: board.id, assets: designAssets(store) };
}

test('a board takes more than 20 reference images', async () => {
  const { store, boardId, assets } = await setup();
  for (let n = 0; n < 21; n++) await assets.add(appId, boardId, 'Ref ' + n, Readable.from([png]), signal);
  expect((await store.read(appId, boardId)).assets).toHaveLength(21);
});

function viewer(shots: ReturnType<typeof createPreviewShots>) {
  const send = vi.fn<(work: PreviewShotWork) => void>();
  shots.watch({ id: appId, viewId: 'view', windowId: 'window', visible: () => true }, send);
  return send;
}

test('a queued screenshot gets its 15 s from when its capture starts', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const shots = createPreviewShots({ designId: (value: unknown) => String(value) } as ReturnType<typeof createBoardStore>,
    async (_app, _board, name) => ({ name }) as never);
  const send = viewer(shots);
  const results = Promise.allSettled(['first', 'second'].map(name => shots.request(appId, 'board', name, signal)));
  for (let done = 0; done < 2; done++) {
    await vi.advanceTimersByTimeAsync(14_000);
    expect(send).toHaveBeenCalledTimes(done + 1);
    await shots.complete(send.mock.calls[done]![0].requestId, 'view', Readable.from([png]));
  }
  expect((await results).map(row => row.status)).toEqual(['fulfilled', 'fulfilled']);
});

test('a screenshot no window can take still expires', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const shots = createPreviewShots({} as ReturnType<typeof createBoardStore>, async () => undefined);
  const result = expect(shots.request(appId, 'board', 'Gone', signal,
    { windowId: 'closed', revision: 'one', current: async () => true })).rejects.toThrow(/did not answer/);
  await vi.advanceTimersByTimeAsync(15_001);
  await result;
});

test('a browser snapshot over 8 MiB reaches the renderer', async () => {
  const shots = createPreviewShots({ designId: (value: unknown) => String(value) } as ReturnType<typeof createBoardStore>,
    async (_app, _board, name) => ({ name }) as never);
  const send = viewer(shots);
  const result = shots.request(appId, 'board', 'Large', signal, { revision: 'one', current: async () => true });
  const snapshot = Buffer.alloc(9 * 1024 * 1024, 1);
  const render = vi.fn(async () => png);
  await shots.complete(send.mock.calls[0]![0].requestId, 'view', Readable.from([snapshot]), signal, render);
  await expect(result).resolves.toEqual({ name: 'Large' });
  expect(render).toHaveBeenCalled();
});

test('a queued board capture gets its 13 s from when its capture starts', async () => {
  const { store, boardId } = await setup();
  const captures = createCaptures(store);
  let offset = 0;
  const now = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => now() + offset);
  const screen = (id: string) => ({ id, revision: 1, frame: 'phone', html: '' }) as never;
  captures.poll(appId, boardId, 'view', false);
  vi.spyOn(store, 'read').mockResolvedValue({ screens: [screen('a'), screen('b')].map(row => row) } as never);
  vi.spyOn(store, 'change').mockResolvedValue(undefined);
  const results = Promise.allSettled(['a', 'b'].map(id => captures.rasterize(appId, boardId, screen(id), signal)));
  for (let done = 0; done < 2; done++) {
    const work = captures.poll(appId, boardId, 'view', false)!;
    // Each capture takes about 11.5 s, with the view still sending heartbeats.
    for (let step = 0; step < 7; step++) {
      offset += 1500;
      captures.poll(appId, boardId, 'view', true);
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    await captures.complete(work.requestId, 'view', Readable.from([Buffer.from(JSON.stringify({ contentHeight: 844, tiles: [tile.toString('base64')] }))]));
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  expect((await results).map(row => row.status)).toEqual(['fulfilled', 'fulfilled']);
}, 30_000);
