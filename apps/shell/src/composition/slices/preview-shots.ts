import { useEffect } from 'react';
import { invoke } from '../../shared/api';

type Rect = { x: number; y: number; width: number; height: number };
type Cycle = {
  frame: () => { app: string; rect: Rect } | undefined;
  poll: (app: string, busy: boolean) => Promise<{ requestId: string } | null>;
  capture: ((rect: Rect) => Promise<Uint8Array>) | undefined;
  send: (requestId: string, result: { png: Uint8Array } | { failed: string }) => Promise<void>;
  busy: boolean;
};

/** One heartbeat. While a preview is on screen it offers to take the agent's screenshot; true means it took one. */
export async function previewShotCycle({ frame, poll, capture, send, busy }: Cycle) {
  const shown = frame();
  if (!shown) return false;
  const work = await poll(shown.app, busy);
  if (!work) return false;
  if (!capture) { await send(work.requestId, { failed: 'Screenshots of the preview work in the Jenzi desktop app only.' }); return true; }
  try { await send(work.requestId, { png: await capture(shown.rect) }); }
  catch (error) { await send(work.requestId, { failed: (error as Error).message || 'The preview could not take a screenshot.' }); }
  return true;
}

/** The first visible preview frame in this window, with its place on screen. */
function visibleFrame() {
  for (const surface of document.querySelectorAll<HTMLElement>('.preview-render[data-app]')) {
    const frame = surface.querySelector('iframe');
    const rect = frame?.getBoundingClientRect();
    if (surface.dataset.app && rect && rect.width > 1 && rect.height > 1 && frame!.offsetParent !== null) {
      return { app: surface.dataset.app, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
    }
  }
  return undefined;
}

/** Lets the agent's design.preview.capture borrow this window's open preview. Mounted once per window. */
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
            poll: (id, isBusy) => invoke('design.preview.poll', { id, viewId, busy: isBusy }, controller.signal),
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
