import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { captureTileHeight, frames, maxCapturePayload, type Screen } from '../contract.ts';
import { DesignUploadRefused, imageHeader, readDesignBody, type BodyStream } from './assets.ts';
import { type createBoardStore, invalid } from './store.ts';

type Result = { contentHeight: number; tiles: string[] };
type Job = { requestId: string; id: string; boardId: string; screen: Screen; claim?: string; claimedAt?: number; result?: Result | string };
const captureMs = 13_000;
const cacheKey = (id: string, boardId: string, screen: Screen) => [id, boardId, screen.id, screen.revision].join('/');

export function createCaptures(store: ReturnType<typeof createBoardStore>) {
  const jobs = new Map<string, Job>();
  const cache = new Map<string, Result>();
  const views = new Map<string, { app: string; board: string; seenAt: number }>();

  async function measure(id: string, boardId: string, screenId: string, revision: unknown, height: unknown, signal: AbortSignal) {
    if (typeof height !== 'number' || !Number.isSafeInteger(height)) invalid('Invalid screen height.');
    return store.change(id, boardId, signal, board => {
      const screen = board.screens.find(row => row.id === screenId)!;
      screen.contentHeight = Math.max(frames[screen.frame].height, Math.min(height, frames[screen.frame].maxHeight));
      return {};
    }, { preserveUpdatedAt: true,
      expected: board => board.screens.some(screen => screen.id === screenId && screen.revision === revision && screen.contentHeight !== height) });
  }

  async function rasterize(id: string, boardId: string, screen: Screen, signal: AbortSignal) {
    const key = cacheKey(id, boardId, screen);
    const open = () => [...views.values()].some(view => view.app === id && view.board === boardId && Date.now() - view.seenAt < 2200);
    if (!open()) {
      await delay(650, undefined, { signal });
      if (!open()) return invalid('Open the board in Design before capturing this screen.');
    }
    const cached = cache.get(key);
    if (cached) return cached;
    const job: Job = { requestId: randomUUID(), id, boardId, screen };
    jobs.set(job.requestId, job);
    try {
      // The 13 s start when a view claims the job; waiting behind another board capture is free.
      for (let since = Date.now(); Date.now() - since < captureMs;) {
        signal.throwIfAborted();
        if (!open()) return invalid('Open the board in Design before capturing this screen.');
        if (typeof job.result === 'string') return invalid(job.result);
        if (job.result) {
          const current = (await store.read(id, boardId)).screens.find(row => row.id === screen.id);
          if (current?.revision !== screen.revision) return invalid('The screen changed while capturing. Capture the new revision.');
          await measure(id, boardId, screen.id, screen.revision, job.result.contentHeight, signal);
          cache.set(key, job.result);
          if (cache.size > 8) cache.delete(cache.keys().next().value!);
          return job.result;
        }
        await delay(100, undefined, { signal });
        if (job.claim && views.has(job.claim)) since = job.claimedAt!;
        else if ([...jobs.values()].some(other => other.boardId === boardId && other.claim && !other.result && views.has(other.claim))) {
          since = Date.now();
        }
      }
      return invalid('The board did not finish rendering. Keep it open and retry capture.');
    } finally { jobs.delete(job.requestId); }
  }

  return {
    measure, rasterize, cached: (id: string, boardId: string, screen: Screen) => cache.get(cacheKey(id, boardId, screen)),
    poll(id: string, boardId: string, viewId: string, busy: boolean) {
      const now = Date.now();
      for (const [key, view] of views) if (now - view.seenAt >= 2200) views.delete(key);
      if (!views.has(viewId) && views.size >= 32) return null;
      views.set(viewId, { app: id, board: boardId, seenAt: now });
      if (busy) return null;
      for (const job of jobs.values()) {
        if (job.id !== id || job.boardId !== boardId || job.result || job.claim && views.has(job.claim)) continue;
        job.claim = viewId;
        job.claimedAt = now;
        return { requestId: job.requestId, screen: job.screen };
      }
      return null;
    },
    async complete(requestId: string, viewId: string, request: BodyStream, signal?: AbortSignal) {
      const job = jobs.get(store.designId(requestId, 'capture'));
      if (!job || job.claim !== store.designId(viewId, 'view') || job.result) return;
      // jini-first: glue — Settle the claimed capture while the HTTP route sends the refusal.
      const body = await readDesignBody(request, maxCapturePayload, signal).catch((error: unknown) => {
        if (error instanceof DesignUploadRefused) job.result = error.message;
        throw error;
      });
      let result;
      try { result = JSON.parse(body.toString('utf8')); }
      catch { return invalid('Invalid capture result.'); }
      if (result?.failed === true) {
        job.result = 'The open board could not render this revision.';
        return;
      }
      const { width, height, maxHeight } = frames[job.screen.frame];
      const { contentHeight, tiles } = result ?? {};
      if (!Number.isInteger(contentHeight) || contentHeight < height || contentHeight > maxHeight
        || !Array.isArray(tiles) || tiles.length !== Math.ceil(contentHeight / captureTileHeight)) invalid('Invalid capture dimensions.');
      for (const [index, data] of tiles.entries()) {
        if (typeof data !== 'string') invalid('Invalid capture tile.');
        const tile = imageHeader(Buffer.from(data, 'base64'));
        if (tile.mimeType !== 'image/png' || tile.width !== width || tile.height !== Math.min(captureTileHeight, contentHeight - index * captureTileHeight)) invalid('Invalid capture tile dimensions.');
      }
      job.result = { contentHeight, tiles };
    },
  };
}
