import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { expect, test, vi } from 'vitest';
import type { PreviewShotWork } from '../src/contract.ts';
import { createDesignTools, designCapabilities } from '../src/server/index.ts';

const appId = 'app-one';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'design-shot-'));
  await mkdir(join(dir, 'checkout'));
  await mkdir(join(dir, 'data', appId), { recursive: true });
  await writeFile(join(dir, 'data', appId, 'app.json'), '{}');
  const tools = createDesignTools(join(dir, 'data'), {
    checkout: join(dir, 'checkout'), isId: value => /^[a-z0-9-]+$/.test(value), designPath: (app, board) => `/design?app=${app}&board=${board}`,
    trashRecord: (() => { throw new Error('unused'); }) as never, loadSampleBoard: async () => ({ screens: [], sketch: [] }), sampleBoardTitle: 'Sample',
    reverseChanges: () => ({ conflicts: [], patch: {}, needsDelete: [] }),
  });
  const signal = new AbortController().signal;
  const board = await tools.dispatch('design.board.create', appId, { title: 'Live' }, signal) as { id: string };
  return { tools, signal, boardId: board.id };
}

function viewer(tools: Awaited<ReturnType<typeof setup>>['tools'], viewId: string,
  { id = appId, windowId = 'window-one', visible = true } = {}) {
  const send = vi.fn<(work: PreviewShotWork) => void>();
  const stop = tools.previewShots.watch({ id, viewId, windowId, visible: () => visible }, send);
  return { viewId, send, stop, work: () => send.mock.calls[0]![0] };
}

test('design.preview.capture is an agent tool and design.preview.poll is not', () => {
  const tool = designCapabilities['design.preview.capture'];
  expect(tool.risk).toBe('write');
  expect(Object.keys(tool.properties).sort()).toEqual(['boardId', 'face', 'name', 'screen']);
  expect(tool.properties.face.enum).toEqual(['web', 'phone']);
  expect(tool.required).toEqual(['boardId']);
  expect(tool.description).toMatch(/Preview/);
  expect('design.preview.poll' in designCapabilities).toBe(false);
});

test('only the initiating window can claim an auto-open job and a changed revision prevents storage', async () => {
  const { tools, signal, boardId } = await setup();
  const target = { windowId: 'window-one', revision: 'first', current: async () => false };
  const result = tools.previewShots.request(appId, boardId, 'Stale', signal, target);
  const wrongWindow = viewer(tools, 'wrong-window', { windowId: 'window-two' });
  const wrongApp = viewer(tools, 'wrong-app', { id: 'app-two' });
  const right = viewer(tools, 'right', { visible: false });
  const second = viewer(tools, 'second', { visible: false });
  for (const view of [wrongWindow, wrongApp, second]) expect(view.send).not.toHaveBeenCalled();
  const work = right.work();
  expect(work?.revision).toBe('first');
  await tools.previewShots.complete(work!.requestId, 'wrong', Readable.from([png]), signal);
  await tools.previewShots.complete(work!.requestId, 'right', Readable.from([png]), signal);
  await expect(result).rejects.toThrow(/changed/);
  const board = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { assets?: unknown[] };
  expect(board.assets ?? []).toEqual([]);
});

test('a phone capture rejects a non-phone PNG without adding a board asset', async () => {
  const { tools, signal, boardId } = await setup();
  const target = { windowId: 'window-one', revision: 'first', phoneHtml: '<div>Phone</div>', current: async () => true };
  const result = tools.previewShots.request(appId, boardId, 'Phone', signal, target);
  const work = viewer(tools, 'desktop', { visible: false }).work();
  expect(work?.phoneHtml).toBe(target.phoneHtml);
  await tools.previewShots.complete(work!.requestId, 'desktop', Readable.from([png]), signal);
  await expect(result).rejects.toThrow(/390 × 844/);
  const board = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { assets?: unknown[] };
  expect(board.assets ?? []).toEqual([]);
});

test('without an open preview it tells the agent to open the preview first', async () => {
  const { tools, signal, boardId } = await setup();
  await expect(tools.dispatch('design.preview.capture', appId, { boardId }, signal)).rejects.toThrow(/Open the Preview tab/);
});

test('a screenshot taken by the open preview lands on the board as a reference image', async () => {
  const { tools, signal, boardId } = await setup();
  const view = viewer(tools, 'view-1');
  const result = tools.dispatch('design.preview.capture', appId, { boardId, name: 'Home screen' }, signal);
  const replay = viewer(tools, view.viewId);
  view.stop();
  expect(replay.work()).toEqual(view.work());
  await tools.previewShots.complete(view.work().requestId, view.viewId, Readable.from([png]));
  const asset = await result as { content: { type: string; text?: string }[] };
  expect(JSON.stringify(asset)).toContain('Home screen');
  const board = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { assets: { name: string; width: number }[] };
  expect(board.assets.map(item => item.name)).toEqual(['Home screen']);
});

test('a failed screenshot reports the reason and adds nothing', async () => {
  const { tools, signal, boardId } = await setup();
  const view = viewer(tools, 'view-2');
  const result = tools.dispatch('design.preview.capture', appId, { boardId }, signal);
  await tools.previewShots.fail(view.work().requestId, view.viewId, 'Screenshots need the Jenzi desktop app.');
  await expect(result).rejects.toThrow(/desktop app/);
  const board = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { assets?: unknown[] };
  expect(board.assets ?? []).toEqual([]);
});

test.each(['restart', 'deadline'])('a saved screenshot stays successful when %s follows the save', async trigger => {
  const { tools, signal, boardId } = await setup();
  const target = { windowId: 'window-one', revision: 'first', current: async () => true };
  const result = tools.previewShots.request(appId, boardId, 'Saved', signal, target);
  void result.catch(() => {});
  const work = viewer(tools, 'viewer').work();
  await tools.previewShots.complete(work!.requestId, 'viewer', Readable.from([png]), signal);
  const clock = trigger === 'deadline' ? vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 15_001) : undefined;
  try {
    if (trigger === 'restart') tools.previewShots.close();
    await expect(result).resolves.toMatchObject({ name: 'Saved' });
  } finally { clock?.mockRestore(); }
  const board = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { assets: { name: string }[] };
  expect(board.assets.map(asset => asset.name)).toEqual(['Saved']);
});

test('a fifth screenshot request waits its turn instead of being refused', async () => {
  const { tools, signal, boardId } = await setup();
  const { send, stop } = viewer(tools, 'desktop');
  const stopping = new AbortController();
  const results = [1, 2, 3, 4, 5, 6].map(n => tools.previewShots.request(appId, boardId, 'Shot ' + n,
    AbortSignal.any([signal, stopping.signal])));
  const settled = Promise.allSettled(results);
  for (let done = 0; done < 6; done++) {
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(done + 1));
    await tools.previewShots.complete(send.mock.calls[done]![0].requestId, 'desktop', Readable.from([png]), signal);
  }
  expect((await settled).map(row => row.status)).toEqual(Array(6).fill('fulfilled'));
  stop();
});

test('a drawing with many elements and much text is saved whole', async () => {
  const { tools, signal, boardId } = await setup();
  const drawing = Array.from({ length: 2500 }, (_, n) => ({ id: 'e' + n, type: 'text', x: n, y: 0, version: 1, text: 'x'.repeat(250) }));
  await tools.dispatch('design.board.layout', appId, { boardId, expectedRevision: 1, items: [], drawing }, signal);
  const board = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { drawing?: unknown[] };
  expect(board.drawing).toHaveLength(2500);
});
