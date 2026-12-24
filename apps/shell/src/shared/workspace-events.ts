import { createWorkspaceStream, type Subscription, type Update } from './workspace-stream';
import { shellWindowId } from './api';

const direct = createWorkspaceStream();
type Request = Pick<Subscription, 'id' | 'topic' | 'viewId' | 'previewVisible'> & { windowId?: string };

export function subscribeWorkspace(request: Request, receive: (value: unknown) => void) {
  const subscription = { windowId: shellWindowId(), ...request, key: crypto.randomUUID() };
  let stop: (() => void) | undefined;
  function fallback() {
    if (!stop) return;
    stop();
    stop = direct(subscription, update => { if (update) receive(update.value); });
  }
  function attach() {
    if (stop) return;
    stop = () => {};
    if (!('SharedWorker' in globalThis) || window.jenziPreview) return fallback();
    try {
      const worker = new SharedWorker(new URL('./workspace.worker.ts', import.meta.url), { type: 'module' });
      const { port } = worker;
      worker.onerror = fallback;
      port.onmessage = ({ data }: MessageEvent<Update | null>) => {
        if (!data) return fallback();
        if (data.key === subscription.key) {
          if (data.cursor !== undefined) Object.assign(subscription, { after: data.cursor });
          receive(data.value);
        }
      };
      stop = () => {
        worker.onerror = null;
        port.onmessage = null;
        // The peer detaches this subscription and closes the port. Closing
        // here could discard the final message during a bfcache transition.
        port.postMessage(null);
      };
      port.postMessage(subscription);
    } catch { fallback(); }
  }
  function detach() { stop?.(); stop = undefined; }
  attach();
  window.addEventListener('pagehide', detach);
  window.addEventListener('pageshow', attach);
  return () => {
    window.removeEventListener('pagehide', detach);
    window.removeEventListener('pageshow', attach);
    detach();
  };
}
