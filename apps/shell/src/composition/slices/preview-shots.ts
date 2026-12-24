import { useEffect } from 'react';
import { readPageContext } from '../../app/page-context';
import { appIdPattern } from '../../shared/contracts';
import type { PreviewShotWork as Work } from '../../shared/design';
import { subscribeWorkspace } from '../../shared/workspace-events';

type Rect = { x: number; y: number; width: number; height: number };
type BrowserSnapshot = { snapshot: string };
type Cycle = {
  frame: () => { app: string; rect: Rect } | undefined;
  work?: Work;
  capture: ((rect: Rect) => Promise<Uint8Array>) | undefined;
  activeApp?: string;
  render?: (id: string, work: Work) => Promise<Uint8Array | BrowserSnapshot>;
  send: (requestId: string, result: { png: Uint8Array } | BrowserSnapshot | { failed: string }) => Promise<void>;
};

type Shot = Parameters<Cycle['send']>[1];

async function renderShot(app: string, work: Work, shown: ReturnType<Cycle['frame']>, { render, capture }: Cycle): Promise<Shot> {
  if (render) {
    const result = await render(app, work);
    return 'snapshot' in result ? result : { png: result };
  }
  if (!capture) return { failed: 'Open Preview with the Jenzi desktop app running.' };
  if (!shown) throw new Error('The preview closed.');
  return { png: await capture(shown.rect) };
}

/** Capture and answer a job already claimed for this viewer by the server. */
export async function previewShotCycle(cycle: Cycle) {
  const shown = cycle.frame();
  const app = cycle.activeApp ?? shown?.app;
  const { work } = cycle;
  if (!app || !work) return false;
  let result: Shot;
  try {
    result = await renderShot(app, work, shown, cycle);
  } catch (error) {
    result = { failed: (error as Error).message || 'The preview could not take a screenshot.' };
  }
  // A server restart can invalidate the claim during capture. Send one result for that claim.
  await cycle.send(work.requestId, result);
  return true;
}

/** The first visible preview frame in this window, with its place on screen. */
function visibleFrame() {
  for (const surface of document.querySelectorAll<HTMLElement>('.preview-render[data-app]')) {
    const frame = surface.querySelector('iframe');
    if (!frame) continue;
    const rect = frame.getBoundingClientRect();
    if (surface.dataset.app && rect.width > 1 && rect.height > 1 && frame.offsetParent !== null
      && frame.dataset.loaded && frame.dataset.loaded === surface.dataset.revision) {
      return { app: surface.dataset.app, revision: surface.dataset.revision, frame,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
    }
  }
  return undefined;
}

function currentApp() {
  const id = readPageContext().appId ?? new URLSearchParams(location.search).get('app');
  return id && appIdPattern.test(id) ? id : undefined;
}

/** The sandbox replies only on the supplied port, after rendering the requested screen. */
async function waitForScreen(frame: HTMLIFrameElement, screen: string | undefined, snapshot: boolean) {
  const { port1, port2 } = new MessageChannel();
  try {
    return await new Promise<unknown[] | undefined>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('The preview did not render the requested screen.')), 4000);
      port1.onmessage = event => {
        clearTimeout(timeout);
        if (!snapshot && event.data === 'ready') resolve(undefined);
        else if (snapshot && Array.isArray(event.data?.nodes)) resolve(event.data.nodes);
        else reject(new Error('The preview could not provide a screenshot.'));
      };
      frame.contentWindow?.postMessage({ type: 'jenzi:preview-shot', screen, snapshot }, '*', [port2]);
    });
  } finally { port1.close(); }
}

/** A dialog or drawer over the frame belongs to the owner, not the app's Design board. */
function unobstructed(frame: HTMLIFrameElement, rect: Rect) {
  if (document.visibilityState !== 'visible' || rect.x < 0 || rect.y < 0 ||
    rect.x + rect.width > innerWidth || rect.y + rect.height > innerHeight) return false;
  for (const x of [0.05, 0.5, 0.95]) for (const y of [0.05, 0.5, 0.95]) {
    if (document.elementFromPoint(rect.x + x * rect.width, rect.y + y * rect.height) !== frame) return false;
  }
  return true;
}

/** Revalidate after navigation, paint and capture. A stale or moved frame must never supply board pixels. */
async function captureFrame(app: string, work: Work, shown: NonNullable<ReturnType<typeof visibleFrame>>) {
  const capture = window.jenziPreview?.capture;
  const nodes = await waitForScreen(shown.frame, work.screen, !capture);
  const stable = () => currentApp() === app && visibleFrame()?.frame === shown.frame
    && shown.frame.dataset.loaded === work.revision && Object.entries(shown.rect)
      .every(([key, value]) => shown.frame.getBoundingClientRect()[key as keyof Rect] === value);
  if (!stable()) return;
  if (!unobstructed(shown.frame, shown.rect)) throw new Error('Show the whole Preview without any open dialogs, then retry.');
  if (!capture) {
    const { width, height } = shown.rect;
    return { snapshot: JSON.stringify({ width: Math.round(width), height: Math.round(height), nodes }) };
  }
  const png = await capture(shown.rect);
  if (!stable() || !unobstructed(shown.frame, shown.rect)) throw new Error('The preview changed during capture.');
  return png;
}

async function captureWeb(app: string, work: Work, signal: AbortSignal, openPreview: (id: string) => void) {
  if (!visibleFrame() && readPageContext().tab !== 'preview') openPreview(app);
  for (const until = Date.now() + 7500; Date.now() < until && currentApp() === app;) {
    signal.throwIfAborted();
    const shown = visibleFrame();
    if (shown && shown.app === app && shown.revision === work.revision) {
      const result = await captureFrame(app, work, shown);
      if (result) return result;
    }
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  throw new Error('The current app revision did not open in Preview. Check the build and try again.');
}

async function captureWork(app: string, work: Work, signal: AbortSignal, openPreview: (id: string) => void) {
  if (currentApp() !== app) throw new Error('Return to this app in Jenzi.');
  if (!work.phoneHtml) return captureWeb(app, work, signal, openPreview);
  // The desktop host already has this job's Expo web build. No renderer HTML is accepted.
  const desktop = window.jenziPreview;
  if (!desktop?.capture || !desktop.capturePhone) return { snapshot: '' };
  const png = await desktop.capturePhone(app, work.phoneHtml, work.screen);
  if (currentApp() !== app) throw new Error('The active app changed.');
  return png;
}

async function sendShot(viewId: string, requestId: string, result: Shot, signal: AbortSignal) {
  const query = new URLSearchParams({ request: requestId, view: viewId, ...('failed' in result ? { failed: result.failed } : {}) });
  if ('snapshot' in result) query.set('render', 'browser');
  const response = await fetch('/api/design/preview-shot?' + query, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
    body: 'snapshot' in result ? result.snapshot : 'png' in result ? new Blob([result.png as BlobPart]) : undefined, signal });
  if (!response.ok) throw new Error('The server did not accept the preview screenshot.');
}

/** Keep the app subscribed from Code as well, so a job from this window can open Preview. */
export function usePreviewShots(openPreview: (id: string) => void, watchRoute: (sync: () => void) => () => void) {
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const viewId = crypto.randomUUID();
    let app: string | undefined;
    let previewVisible = false;
    let unsubscribe: (() => void) | undefined;
    let lastRequest: string | undefined;
    let capture: Promise<unknown> = Promise.resolve();
    const receive = (id: string, work: Work) => {
      // Stream replacement can replay the same claim while capture or upload is in progress.
      if (lastRequest === work.requestId) return;
      lastRequest = work.requestId;
      capture = capture.then(() => {
        signal.throwIfAborted();
        return previewShotCycle({ work, activeApp: id, frame: visibleFrame, capture: window.jenziPreview?.capture,
          render: (target, job) => captureWork(target, job, signal, openPreview),
          send: (requestId, result) => sendShot(viewId, requestId, result, signal) });
      }).catch(() => { /* A rejected upload cannot be applied to a different claim. */ });
    };
    const sync = () => {
      if (signal.aborted) return;
      const id = currentApp();
      const visible = !!id && document.visibilityState === 'visible' && visibleFrame()?.app === id;
      if (app === id && previewVisible === visible) return;
      unsubscribe?.();
      app = id;
      previewVisible = visible;
      unsubscribe = id ? subscribeWorkspace({ id, topic: 'preview-shot', viewId, previewVisible },
        work => receive(id, work as Work)) : undefined;
    };
    const unwatch = watchRoute(() => queueMicrotask(sync));
    // Frame load, replacement and tab visibility can change without changing the app route.
    const preview = new MutationObserver(sync);
    preview.observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['data-app', 'data-loaded', 'data-revision', 'hidden', 'class', 'style'] });
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('resize', sync);
    sync();
    return () => {
      controller.abort();
      preview.disconnect();
      unwatch();
      unsubscribe?.();
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('resize', sync);
    };
  }, [openPreview, watchRoute]);
}
