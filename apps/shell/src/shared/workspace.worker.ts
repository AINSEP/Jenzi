import { createWorkspaceStream, type Subscription } from './workspace-stream';

const subscribe = createWorkspaceStream();
self.addEventListener('connect', event => {
  const port = (event as MessageEvent).ports[0];
  let close: (() => void) | undefined;
  function detach() {
    close?.();
    close = undefined;
  }
  port.addEventListener('close', detach);
  port.onmessage = ({ data }: MessageEvent<Subscription | null>) => {
    detach();
    if (!data) { port.close(); return; }
    const key = data.key;
    // The shared process assigns the routing key, never a subscribing page.
    close = subscribe({ ...data, key: crypto.randomUUID() }, update =>
      port.postMessage(update && { ...update, key }));
  };
});
