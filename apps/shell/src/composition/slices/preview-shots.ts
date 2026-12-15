import { useEffect } from 'react';
import { invoke, shellWindowId } from '../../shared/api';
import { appIdPattern, type Operations } from '../../shared/contracts';
import { workspaceLandingPath } from '../../shared/shell-pages';
import { navigation } from '../../app/history.hooks';

type Rect = { x: number; y: number; width: number; height: number };
type Work = NonNullable<Operations['design.preview.poll']['output']>;
type Cycle = {
  frame: () => { app: string; rect: Rect } | undefined;
  poll: (app: string, busy: boolean) => Promise<Work | null>;
  capture: ((rect: Rect) => Promise<Uint8Array>) | undefined;
  activeApp?: string;
  render?: (id: string, work: Work) => Promise<Uint8Array>;
  send: (requestId: string, result: { png: Uint8Array } | { failed: string }) => Promise<void>;
  busy: boolean;
};

/** One heartbeat. While a preview is on screen it offers to take the agent's screenshot; true means it took one. */
export async function previewShotCycle({ frame, poll, capture, send, busy, activeApp, render }: Cycle) {
  const shown = frame();
  const app = activeApp ?? shown?.app;
  if (!app) return false;
  const work = await poll(app, busy);
  if (!work) return false;
  if (!capture) { await send(work.requestId, { failed: 'Screenshots of the preview work in the Jenzi desktop app only.' }); return true; }
  try {
    if (render) await send(work.requestId, { png: await render(app, work) });
    else if (shown) await send(work.requestId, { png: await capture(shown.rect) });
    else throw new Error('The preview closed.');
  }
  catch (error) { await send(work.requestId, { failed: (error as Error).message || 'The preview could not take a screenshot.' }); }
  return true;
}

/** The first visible preview frame in this window, with its place on screen. */
function visibleFrame() {
  for (const surface of document.querySelectorAll<HTMLElement>('.preview-render[data-app]')) {
    const frame = surface.querySelector('iframe');
    const rect = frame?.getBoundingClientRect();
    if (surface.dataset.app && frame && rect && rect.width > 1 && rect.height > 1 && frame.offsetParent !== null
      && frame.dataset.loaded && frame.dataset.loaded === surface.dataset.revision) {
      return { app: surface.dataset.app, revision: surface.dataset.revision, frame,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
    }
  }
  return undefined;
}

function currentApp() {
  const id = new URLSearchParams(location.search).get('app');
  return id && appIdPattern.test(id) ? id : undefined;
}

/** The sandbox only acknowledges a rendered root or the requested screen marker. */
async function waitForScreen(frame: HTMLIFrameElement, screen?: string) {
  const { port1, port2 } = new MessageChannel();
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('The preview did not render the requested screen.')), 4000);
      port1.onmessage = event => { if (event.data === 'ready') { clearTimeout(timeout); resolve(); } };
      frame.contentWindow?.postMessage({ type: 'jenzi:preview-shot', screen }, '*', [port2]);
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
async function captureWork(app: string, work: Work, signal: AbortSignal) {
  const desktop = window.jenziPreview;
  if (currentApp() !== app || !desktop?.capture) throw new Error('Return to this app in Jenzi desktop.');
  if (work.phoneHtml) {
    if (!desktop.capturePhone) throw new Error('Phone captures require Jenzi desktop.');
    const png = await desktop.capturePhone(app, work.phoneHtml, work.screen);
    if (currentApp() !== app) throw new Error('The active app changed.');
    return png;
  }
  if (!visibleFrame()) navigation.navigate({ base: '', routePath: workspaceLandingPath(app, 'Preview') });
  for (const until = Date.now() + 7500; Date.now() < until && currentApp() === app;) {
    signal.throwIfAborted();
    const shown = visibleFrame();
    if (shown?.app === app && shown.revision === work.revision) {
      await waitForScreen(shown.frame, work.screen);
      const stable = () => currentApp() === app && visibleFrame()?.frame === shown.frame
        && shown.frame.dataset.loaded === work.revision && Object.entries(shown.rect)
          .every(([key, value]) => shown.frame.getBoundingClientRect()[key as keyof Rect] === value);
      if (!stable()) continue;
      if (!unobstructed(shown.frame, shown.rect)) throw new Error('Show the whole Preview without any open dialogs, then retry.');
      const png = await desktop.capture(shown.rect);
      if (!stable() || !unobstructed(shown.frame, shown.rect)) throw new Error('The preview changed during capture.');
      return png;
    }
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  throw new Error('The current app revision did not open in Preview. Check the build and try again.');
}

/** One bounded job at a time in this window. Only desktop polls from an app without an open Preview. */
export function usePreviewShots() {
  useEffect(() => {
    const controller = new AbortController();
    const viewId = crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout>;
    let busy = false;
    const tick = async () => {
      try {
        if (!busy) {
          busy = true;
          await previewShotCycle({ busy: false, frame: visibleFrame, capture: window.jenziPreview?.capture,
            activeApp: window.jenziPreview?.capture ? currentApp() : undefined,
            render: (id, work) => captureWork(id, work, controller.signal),
            poll: (id, isBusy) => invoke('design.preview.poll', { id, viewId, windowId: shellWindowId(), busy: isBusy }, controller.signal),
            send: async (request, result) => {
              const query = new URLSearchParams({ request, view: viewId, ...('failed' in result ? { failed: result.failed } : {}) });
              await fetch('/api/design/preview-shot?' + query, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
                body: 'png' in result ? new Blob([result.png as BlobPart]) : undefined, signal: controller.signal });
            } }).finally(() => { busy = false; });
        }
      } catch { /* The next heartbeat reconnects. */ }
      if (!controller.signal.aborted) timer = setTimeout(tick, 500);
    };
    void tick();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
}
