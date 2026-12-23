import { createDeadlineSignal } from '@jini-ai/platform';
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
  signal: AbortSignal; target?: PreviewTarget; settled?: true; committing?: true;
  claimTimer?: ReturnType<typeof setTimeout>; finish: (result: ReferenceImage | Error) => void; };
type Add = (id: string, boardId: string, name: string, request: BodyStream, signal: AbortSignal) => Promise<ReferenceImage | undefined>;
const seenWindow = 2200;
const noPreviewMessage = 'Open the Preview tab for this app first (apps.open with tab Preview), then try again.';
const noAnswerMessage = 'The preview did not answer. Keep the Preview tab open and try again.';
const shotFailure = (message: string) => new ToolInputError({ message });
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
  const viewExpiry = (id: string) => Math.max(0, ...[...views.values()]
    .filter(view => view.app === id).map(view => view.seenAt + seenWindow));
  const open = (id: string) => viewExpiry(id) > Date.now();

  function registerViewer(id: string, viewId: string) {
    const now = Date.now();
    for (const [key, view] of views) if (now - view.seenAt >= seenWindow) views.delete(key);
    if (!views.has(viewId) && views.size >= 32) return false;
    views.set(viewId, { app: id, seenAt: now });
    return true;
  }

  function claimed(requestId: string, viewId: string) {
    const job = jobs.get(store.designId(requestId, 'capture'));
    if (job && job.claim === store.designId(viewId, 'view') && !job.settled && !job.saving) return job;
  }

  async function readScreenshot(job: Job, request: BodyStream, active: AbortSignal, render?: PreviewRenderer) {
    const snapshot = await readDesignBody(request, maxReferenceBytes, active);
    active.throwIfAborted();
    if (!render) return snapshot;
    // Resolve the mobile document only from the claimed job.
    if (!job.target || !jobs.has(job.requestId) || !await job.target.current()) invalid('The preview source changed. Capture again.');
    return render({ snapshot, phoneHtml: job.target.phoneHtml, screen: job.target.screen, signal: active });
  }

  function watchUnclaimed(job: Job) {
    const remaining = viewExpiry(job.id) - Date.now();
    if (remaining <= 0) job.finish(shotFailure(noPreviewMessage));
    else job.claimTimer = setTimeout(() => watchUnclaimed(job), remaining);
  }

  function requestShot(id: string, boardId: string, name: string, active: AbortSignal, target?: PreviewTarget) {
    const deadline = createDeadlineSignal({ waitMs: 15_000 });
    const signal = AbortSignal.any([active, deadline.signal]);
    const result = Promise.withResolvers<ReferenceImage>();
    const job: Job = { requestId: randomUUID(), id, boardId, name, signal, target, finish(value) {
      if (job.settled) return;
      job.settled = true;
      if (value instanceof Error) result.reject(value);
      else result.resolve(value);
    } };
    const abort = () => {
      // Storage may already have updated the board. Wait for its authoritative result.
      if (job.committing) return;
      const reason: unknown = active.reason;
      job.finish(reason instanceof Error ? reason : shotFailure(noAnswerMessage));
    };
    jobs.set(job.requestId, job);
    signal.addEventListener('abort', abort, { once: true });
    if (!target) watchUnclaimed(job);
    return result.promise.finally(() => {
      signal.removeEventListener('abort', abort);
      clearTimeout(job.claimTimer);
      deadline.dispose();
      jobs.delete(job.requestId);
    });
  }

  return {
    close() {
      // An interrupted request and its upload belong to this server instance.
      shutdown.abort(shotFailure(previewShotRestartMessage));
    },
    /** Wait for the open preview to take a screenshot and add it to the board. */
    async request(id: string, boardId: string, name: string, signal: AbortSignal, target?: PreviewTarget) {
      const active = AbortSignal.any([signal, shutdown.signal]);
      active.throwIfAborted();
      if (!target && !open(id)) {
        try { await delay(650, undefined, { signal: active }); }
        catch (error) { active.throwIfAborted(); throw error; }
        if (!open(id)) return invalid(noPreviewMessage);
      }
      if (jobs.size >= 4) return invalid('A preview screenshot is already in progress. Try again shortly.');
      return requestShot(id, boardId, name, active, target);
    },
    poll(id: string, viewId: string, busy: boolean, windowId?: string) {
      if (shutdown.signal.aborted || !registerViewer(id, viewId) || busy) return null;
      const job = [...jobs.values()].find(candidate => {
        if (candidate.id !== id || candidate.settled || candidate.claim) return false;
        const target = candidate.target;
        if (!target) return true;
        if (!windowId) return false;
        return target.windowId ? target.windowId === windowId : [...views.values()].filter(view => view.app === id).length === 1;
      });
      if (!job) return null;
      job.claim = viewId;
      clearTimeout(job.claimTimer);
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
        job.committing = true;
        const image = await add(job.id, job.boardId, job.name, Readable.from([bytes]), active);
        job.finish(image ?? shotFailure('The board changed before the screenshot was saved.'));
      } catch (error) {
        // jini-first: glue — Surface inbound refusals after settling the claimed preview job.
        job.finish(shotFailure((error as Error).message || 'Jenzi could not save the screenshot.'));
        if (error instanceof DesignUploadRefused) throw error;
      }
      return true;
    },
    async fail(requestId: string, viewId: string, reason: string) {
      const job = claimed(requestId, viewId);
      if (!job) return false;
      job.finish(shotFailure(reason.slice(0, 200) || 'The preview could not take a screenshot.'));
      return true;
    },
  };
}
