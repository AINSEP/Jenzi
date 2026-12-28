import { createDeadlineSignal } from '@jini-ai/platform';
import { constants } from 'node:buffer';
import { ToolInputError } from '@jini-ai/core';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { PreviewShotWork, ReferenceImage } from '../contract.ts';
import { invalid, type createBoardStore } from './store.ts';
import { DesignUploadRefused, imageHeader, readDesignBody, type BodyStream } from './assets.ts';
import { maxReferenceBytes } from '../contract.ts';
import { Readable } from 'node:stream';

export type PreviewTarget = {
  windowId?: string; revision: string; screen?: string; phoneHtml?: string; current: () => Promise<boolean>;
};
export type PreviewRenderer = (input: { snapshot: Buffer; phoneHtml?: string; screen?: string; signal: AbortSignal }) => Promise<Buffer>;
type Job = { requestId: string; id: string; boardId: string; name: string; claim?: string; saving?: true;
  signal: AbortSignal; target?: PreviewTarget; committing?: true;
  expiry: AbortController; deadline?: ReturnType<typeof createDeadlineSignal>;
  claimTimer?: ReturnType<typeof setTimeout>; finish: (result: ReferenceImage | Error) => void; };
type Add = (id: string, boardId: string, name: string, request: BodyStream, signal: AbortSignal) => Promise<ReferenceImage | undefined>;
type Viewer = { id: string; viewId: string; windowId: string; visible: () => boolean };
type Watcher = Viewer & { send: (work: PreviewShotWork) => void };
const reconnectMs = 650;
const captureMs = 15_000;
// A browser snapshot is re-encoded as base64 inside one script string, so V8's string length bounds it.
const maxSnapshotBytes = Math.floor((constants.MAX_STRING_LENGTH - 65_536) / 4) * 3;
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
  const views = new Map<string, Watcher>();
  const open = (id: string) => [...views.values()].some(view => view.id === id && view.visible());

  function canClaim(job: Job, view: Watcher) {
    if (job.id !== view.id || job.claim) return false;
    if (!job.target) return view.visible();
    if (job.target.windowId) return job.target.windowId === view.windowId;
    return [...views.values()].filter(candidate => candidate.id === view.id).length === 1;
  }

  function sendWork(job: Job, view: Watcher) {
    const { requestId, target } = job;
    view.send({ requestId, revision: target?.revision, phoneHtml: target?.phoneHtml, screen: target?.screen });
  }

  function offerWork(view: Watcher) {
    const pending = [...jobs.values()];
    if (pending.some(job => job.claim === view.viewId)) return;
    const job = pending.find(candidate => canClaim(candidate, view));
    if (!job) return;
    job.claim = view.viewId;
    clearTimeout(job.claimTimer);
    disarm(job);
    arm(job);
    sendWork(job, view);
  }

  function arm(job: Job) {
    if (job.deadline) return;
    const deadline = createDeadlineSignal({ waitMs: captureMs });
    job.deadline = deadline;
    deadline.signal.addEventListener('abort', () => job.expiry.abort(deadline.signal.reason), { once: true });
  }

  function disarm(job: Job) {
    job.deadline?.dispose();
    job.deadline = undefined;
  }

  /** Waiting behind another capture is free. A job that no window is working towards still expires. */
  function watchQueue() {
    const busy = new Set([...jobs.values()].map(job => job.claim));
    for (const job of jobs.values()) {
      if (job.claim) continue;
      if ([...views.values()].some(view => busy.has(view.viewId) && canClaim(job, view))) disarm(job);
      else arm(job);
    }
  }

  function offerJobs() {
    if (shutdown.signal.aborted) return;
    for (const view of views.values()) offerWork(view);
    watchQueue();
  }

  function claimed(requestId: string, viewId: string) {
    const job = jobs.get(store.designId(requestId, 'capture'));
    if (job && job.claim === store.designId(viewId, 'view') && !job.saving) return job;
  }

  async function readScreenshot(job: Job, request: BodyStream, active: AbortSignal, render?: PreviewRenderer) {
    const snapshot = await readDesignBody(request, render ? maxSnapshotBytes : maxReferenceBytes, active);
    active.throwIfAborted();
    if (!render) return snapshot;
    // Resolve the mobile document only from the claimed job.
    if (!job.target || !jobs.has(job.requestId) || !await job.target.current()) invalid('The preview source changed. Capture again.');
    return render({ snapshot, phoneHtml: job.target.phoneHtml, screen: job.target.screen, signal: active });
  }

  function watchUnclaimed(job: Job) {
    if (job.target || job.claim) return;
    if (open(job.id)) {
      clearTimeout(job.claimTimer);
      job.claimTimer = undefined;
    } else {
      job.claimTimer ??= setTimeout(() => job.finish(shotFailure(noPreviewMessage)), reconnectMs);
    }
  }

  function updateViewers() {
    for (const job of jobs.values()) watchUnclaimed(job);
    offerJobs();
  }

  function requestShot(id: string, boardId: string, name: string, active: AbortSignal, target?: PreviewTarget) {
    const expiry = new AbortController();
    const signal = AbortSignal.any([active, expiry.signal]);
    return new Promise<ReferenceImage>((resolve, reject) => {
      const job: Job = { requestId: randomUUID(), id, boardId, name, signal, expiry, target, finish(value) {
        if (!jobs.delete(job.requestId)) return;
        signal.removeEventListener('abort', abort);
        clearTimeout(job.claimTimer);
        disarm(job);
        if (value instanceof Error) reject(value);
        else resolve(value);
        offerJobs();
      } };
      const abort = () => {
        // Storage may already have updated the board. Wait for its authoritative result.
        if (job.committing) return;
        const reason: unknown = active.reason;
        job.finish(reason instanceof Error ? reason : shotFailure(noAnswerMessage));
      };
      jobs.set(job.requestId, job);
      signal.addEventListener('abort', abort, { once: true });
      watchUnclaimed(job);
      offerJobs();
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
        try { await delay(reconnectMs, undefined, { signal: active }); }
        catch (error) { active.throwIfAborted(); throw error; }
        if (!open(id)) return invalid(noPreviewMessage);
      }
      return requestShot(id, boardId, name, active, target);
    },
    updateViewers,
    watch(viewer: Viewer, send: Watcher['send']) {
      if (shutdown.signal.aborted || (!views.has(viewer.viewId) && views.size >= 32)) return () => {};
      const view = { ...viewer, send };
      views.set(view.viewId, view);
      // A replacement stream can lose a delivered event. Replay only to the original claimant.
      const claim = [...jobs.values()].find(job => job.claim === view.viewId && job.id === view.id);
      if (claim && !claim.saving) sendWork(claim, view);
      updateViewers();
      return () => {
        if (views.get(view.viewId) !== view) return;
        views.delete(view.viewId);
        updateViewers();
      };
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
