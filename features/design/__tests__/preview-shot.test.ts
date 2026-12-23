import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { expect, test, vi } from 'vitest';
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
  expect(tools.previewShots.poll(appId, 'other', false, 'window-two')).toBeNull();
  expect(tools.previewShots.poll('app-two', 'other', false, target.windowId)).toBeNull();
  const work = tools.previewShots.poll(appId, 'right', false, target.windowId);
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
  const work = tools.previewShots.poll(appId, 'desktop', false, target.windowId);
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
  const viewer = 'view-1';
  // The open preview heartbeats; the first poll after the request claims the job.
  await tools.dispatch('design.preview.poll', appId, { viewId: viewer }, signal);
  const result = tools.dispatch('design.preview.capture', appId, { boardId, name: 'Home screen' }, signal);
  let work: { requestId: string } | null = null;
  for (let i = 0; i < 50 && !work; i++) {
    work = await tools.dispatch('design.preview.poll', appId, { viewId: viewer }, signal) as typeof work;
    if (!work) await new Promise(done => setTimeout(done, 20));
  }
  expect(work).not.toBeNull();
  await tools.previewShots.complete(work!.requestId, viewer, Readable.from([png]));
  const asset = await result as { content: { type: string; text?: string }[] };
  expect(JSON.stringify(asset)).toContain('Home screen');
  const board = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { assets: { name: string; width: number }[] };
  expect(board.assets.map(item => item.name)).toEqual(['Home screen']);
});

test('a failed screenshot reports the reason and adds nothing', async () => {
  const { tools, signal, boardId } = await setup();
  const viewer = 'view-2';
  await tools.dispatch('design.preview.poll', appId, { viewId: viewer }, signal);
  const result = tools.dispatch('design.preview.capture', appId, { boardId }, signal);
  let work: { requestId: string } | null = null;
  for (let i = 0; i < 50 && !work; i++) {
    work = await tools.dispatch('design.preview.poll', appId, { viewId: viewer }, signal) as typeof work;
    if (!work) await new Promise(done => setTimeout(done, 20));
  }
  await tools.previewShots.fail(work!.requestId, viewer, 'Screenshots need the Jenzi desktop app.');
  await expect(result).rejects.toThrow(/desktop app/);
  const board = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { assets?: unknown[] };
  expect(board.assets ?? []).toEqual([]);
});

test.each(['restart', 'deadline'])('a saved screenshot stays successful when %s follows the save', async trigger => {
  const { tools, signal, boardId } = await setup();
  const target = { windowId: 'window-one', revision: 'first', current: async () => true };
  const result = tools.previewShots.request(appId, boardId, 'Saved', signal, target);
  void result.catch(() => {});
  const work = tools.previewShots.poll(appId, 'viewer', false, target.windowId);
  await tools.previewShots.complete(work!.requestId, 'viewer', Readable.from([png]), signal);
  const clock = trigger === 'deadline' ? vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 15_001) : undefined;
  try {
    if (trigger === 'restart') tools.previewShots.close();
    await expect(result).resolves.toMatchObject({ name: 'Saved' });
  } finally { clock?.mockRestore(); }
  const board = await tools.dispatch('design.board.open', appId, { boardId }, signal) as { assets: { name: string }[] };
  expect(board.assets.map(asset => asset.name)).toEqual(['Saved']);
});
