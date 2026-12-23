import { ToolInputError } from '@jini-ai/core';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { ReferenceImage } from '../contract.ts';
import { invalid, type createBoardStore } from './store.ts';
import { DesignUploadRefused, imageHeader, readDesignBody, type BodyStream } from './assets.ts';
import { maxReferenceBytes } from '../contract.ts';
import { Readable } from 'node:stream';

export type PreviewTarget = {
  windowId?: string; revision: string; screen?: string; phoneHtml?: string; current: () => Promise<boolean>;
};
export type PreviewRenderer = (input: { snapshot: Buffer; phoneHtml?: string; screen?: string; signal: AbortSignal }) => Promise<Buffer>;
type Job = { requestId: string; id: string; boardId: string; name: string; claim?: string; saving?: true;
  signal: AbortSignal; target?: PreviewTarget; result?: ReferenceImage | string };
type Add = (id: string, boardId: string, name: string, request: BodyStream, signal: AbortSignal) => Promise<ReferenceImage | undefined>;
const seenWindow = 2200;
export const previewShotRestartMessage = 'The server restarted during the preview screenshot. Try again when it is back.';

function validatePhoneShot(target: PreviewTarget | undefined, bytes: Buffer) {
  if (!target?.phoneHtml) return;
  const image = imageHeader(bytes);
  if (image.mimeType !== 'image/png' || image.width !== 390 || image.height !== 844) invalid('Expected a 390 × 844 Expo web PNG.');
}

/**
 * Screenshots of the live preview. Only a window that shows the preview can take one, so the
 * server queues the request and the open preview claims it, the way Design boards claim captures.
 */
export function createPreviewShots(store: ReturnType<typeof createBoardStore>, add: Add) {
  const jobs = new Map<string, Job>();
  const shutdown = new AbortController();
  const views = new Map<string, { app: string; seenAt: number }>();
  const open = (id: string) => [...views.values()].some(view => view.app === id && Date.now() - view.seenAt < seenWindow);
  const noPreview = () => invalid('Open the Preview tab for this app first (apps.open with tab Preview), then try again.');

  function registerViewer(id: string, viewId: string) {
    const now = Date.now();
    for (const [key, view] of views) if (now - view.seenAt >= seenWindow) views.delete(key);
    if (!views.has(viewId) && views.size >= 32) return false;
    views.set(viewId, { app: id, seenAt: now });
    return true;
  }

  function claimed(requestId: string, viewId: string) {
    const job = jobs.get(store.designId(requestId, 'capture'));
    if (job && job.claim === store.designId(viewId, 'view') && !job.result && !job.saving) return job;
  }

  async function readScreenshot(job: Job, request: BodyStream, active: AbortSignal, render?: PreviewRenderer) {
    const snapshot = await readDesignBody(request, maxReferenceBytes, active);
    active.throwIfAborted();
    if (!render) return snapshot;
    // Resolve the mobile document only from the claimed job.
    if (!job.target || !jobs.has(job.requestId) || !await job.target.current()) invalid('The preview source changed. Capture again.');
    return render({ snapshot, phoneHtml: job.target.phoneHtml, screen: job.target.screen, signal: active });
  }

  async function waitForResult(job: Job) {
    for (const until = Date.now() + 15_000; Date.now() < until;) {
      job.signal.throwIfAborted();
      if (typeof job.result === 'string') return invalid(job.result);
      if (job.result) return job.result;
      if (!job.target && !job.claim && !open(job.id)) return noPreview();
      await delay(100, undefined, { signal: job.signal });
    }
    return invalid('The preview did not answer. Keep the Preview tab open and try again.');
  }

  return {
    close() {
      // An interrupted request and its upload belong to this server instance.
      shutdown.abort(new ToolInputError({ message: previewShotRestartMessage }));
    },
    /** Wait for the open preview to take a screenshot and add it to the board. */
    async request(id: string, boardId: string, name: string, signal: AbortSignal, target?: PreviewTarget) {
      const active = AbortSignal.any([signal, shutdown.signal]);
      let job: Job | undefined;
      try {
        active.throwIfAborted();
        if (!target && !open(id)) {
          await delay(650, undefined, { signal: active });
          if (!open(id)) return noPreview();
        }
        if (jobs.size >= 4) return invalid('A preview screenshot is already in progress. Try again shortly.');
        job = { requestId: randomUUID(), id, boardId, name, signal: active, target };
        jobs.set(job.requestId, job);
        return await waitForResult(job);
      } catch (error) {
        // timers/promises wraps abort reasons. Preserve the tool error for the waiting caller.
        if (shutdown.signal.aborted && active.reason === shutdown.signal.reason) active.throwIfAborted();
        throw error;
      } finally {
        if (job) jobs.delete(job.requestId);
      }
    },
    poll(id: string, viewId: string, busy: boolean, windowId?: string) {
      if (shutdown.signal.aborted || !registerViewer(id, viewId) || busy) return null;
      const job = [...jobs.values()].find(candidate => {
        if (candidate.id !== id || candidate.result || candidate.claim) return false;
        const target = candidate.target;
        if (!target) return true;
        if (!windowId) return false;
        return target.windowId ? target.windowId === windowId : [...views.values()].filter(view => view.app === id).length === 1;
      });
      if (!job) return null;
      job.claim = viewId;
      const target = job.target;
      return { requestId: job.requestId, revision: target?.revision, phoneHtml: target?.phoneHtml, screen: target?.screen };
    },
    async complete(requestId: string, viewId: string, request: BodyStream, signal = new AbortController().signal, render?: PreviewRenderer) {
      const job = claimed(requestId, viewId);
      if (!job) return false;
      job.saving = true;
      try {
        // A save or cancelled turn during the upload must not attach obsolete pixels to the board.
        const active = AbortSignal.any([signal, job.signal]);
        const bytes = await readScreenshot(job, request, active, render);
        validatePhoneShot(job.target, bytes);
        if (job.target && !await job.target.current()) invalid('The preview source changed. Capture again.');
        if (!jobs.has(requestId)) return false;
        active.throwIfAborted();
        const image = await add(job.id, job.boardId, job.name, Readable.from([bytes]), active);
        job.result = image ?? 'The board changed before the screenshot was saved.';
      } catch (error) {
        // jini-first: glue — Surface inbound refusals after settling the claimed preview job.
        job.result = (error as Error).message || 'Jenzi could not save the screenshot.';
        if (error instanceof DesignUploadRefused) throw error;
      }
      return true;
    },
    async fail(requestId: string, viewId: string, reason: string) {
      const job = claimed(requestId, viewId);
      if (!job) return false;
      job.result = reason.slice(0, 200) || 'The preview could not take a screenshot.';
      return true;
    },
  };
}
