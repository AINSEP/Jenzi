// The iframe owns the blob so the worker inherits its opaque origin and CSP.
// App source is transferred as data and never interpolated into a document.
const workerHead = `
  'use strict';
  for (const name of ['importScripts', 'Worker', 'SharedWorker']) {
    Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false });
  }
`;

const workerTail = `
  if (typeof jenziApp.default?.fetch !== 'function') throw Error('Missing fetch handler');
  self.onmessage = async ({ data: { method, path, body, contentType }, ports }) => {
    const reply = ports[0];
    try {
      const input = new Request('https://app.invalid' + path, {
        method, headers: { 'Content-Type': contentType }, credentials: 'omit',
        body: method === 'POST' ? body : undefined
      });
      const result = await jenziApp.default.fetch(input);
      if (!(result instanceof Response)) throw Error('Expected a Response');
      const text = await result.text();
      if (new TextEncoder().encode(text).length > 65536) throw Error('Response too large');
      reply.postMessage({ status: result.status, body: text,
        contentType: result.headers.get('content-type')?.split(';')[0].trim().toLowerCase() });
    } catch { reply.postMessage(null); }
    finally { reply.close(); }
  };
  self.postMessage('ready');
`;

function frameDocument() {
  const nonce = crypto.randomUUID().replaceAll('-', '');
  return `<!doctype html><meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; connect-src 'none'; script-src 'nonce-${nonce}' blob:; worker-src blob:; base-uri 'none'; form-action 'none'">
    <script nonce="${nonce}">
      addEventListener('message', function boot(event) {
        if (event.source !== parent || event.ports.length !== 1) return;
        removeEventListener('message', boot);
        const port = event.ports[0];
        const url = URL.createObjectURL(new Blob([${JSON.stringify(workerHead)}, event.data, '\\n', ${JSON.stringify(workerTail)}],
          { type: 'text/javascript' }));
        const worker = new Worker(url);
        worker.onerror = error => {
          error.preventDefault();
          port.postMessage('failed');
          worker.terminate();
        };
        worker.onmessage = ({ data }) => {
          URL.revokeObjectURL(url);
          if (data !== 'ready') return;
          worker.onmessage = null;
          port.onmessage = ({ data, ports }) => worker.postMessage(data, ports);
          port.postMessage('ready');
        };
      });
    </script>`;
}

export type RoomRequest = {
  requestId: string; method: 'POST' | 'GET'; path: string; body: string; contentType: string;
};
type Result = { status: number; body: string; contentType: 'text/plain' | 'application/json' };

function validResult(data: unknown): Result | undefined {
  if (!data || typeof data !== 'object') return;
  const { status, body, contentType } = data as Partial<Result>;
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 200 || status > 599 ||
      (status >= 300 && status < 400) || typeof body !== 'string' || new TextEncoder().encode(body).length > 65536) return;
  return { status, body, contentType: contentType === 'application/json' ? contentType : 'text/plain' };
}

export function startRoomWorker(source: string, ready: () => void, failed: () => void) {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = 'Local app server sandbox';
  frame.sandbox.add('allow-scripts');
  frame.srcdoc = frameDocument();
  const { port1, port2 } = new MessageChannel();
  const pending = new Map<string, MessagePort>();
  port1.onmessage = ({ data }) => data === 'ready' ? ready() : failed();
  frame.addEventListener('load', () => frame.contentWindow?.postMessage(source, '*', [port2]), { once: true });
  document.body.appendChild(frame);
  return {
    request({ requestId, method, path, body, contentType }: RoomRequest, respond: (result: Result) => void) {
      if (pending.has(requestId)) return;
      // Each worker call receives one reply port, never a shell credential,
      // room capability, session ID or access to another request's response.
      const { port1: reply, port2: target } = new MessageChannel();
      pending.set(requestId, reply);
      reply.onmessage = ({ data }) => {
        if (!pending.delete(requestId)) return;
        reply.close();
        const result = validResult(data);
        if (result) respond(result);
        else failed();
      };
      port1.postMessage({ method, path, body, contentType }, [target]);
    },
    dispose() {
      for (const reply of pending.values()) reply.close();
      pending.clear();
      port1.close();
      frame.remove();
    },
  };
}
