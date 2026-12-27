import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { isIP } from 'node:net';
import { redactSecrets } from '@jini-ai/core';
import { bridgeFiles } from './phone-bridge-plugin.ts';

export type PhoneBridgeEvent =
  | { type: 'connect'; id: string; name: string; platform: 'ios' | 'android'; peerAddress?: string }
  | { type: 'log'; id: string; level: 'log' | 'warn' | 'error'; message: string; stack?: string; componentStack?: string }
  | { type: 'disconnect'; id: string };
type Listener = (event: PhoneBridgeEvent) => void;
export type PhoneBridge = {
  listen: (listener: Listener) => () => void;
  capture: (id: string, signal: AbortSignal) => Promise<string | undefined>;
};

/** Outside tool and phone text is shown to the owner and the assistant: no credentials, no account home folders. */
export function withoutOwnerDetails(value: string) {
  return redactSecrets({ input: value }).replace(/\/(?:Users|home)\/[^/\s]+|[A-Z]:\\Users\\[^\\\s]+/gi, '~');
}

function text(value: unknown) {
  if (typeof value !== 'string' || value.length > 16_384) return '';
  return withoutOwnerDetails(value);
}

/** Only the public verification key enters the mirror. Each preview signs the
 * local plugin's fresh challenge with a session key held by the shell alone. */
export function createPhoneBridge(signal: AbortSignal) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const listeners = new Set<Listener>();
  const devices = new Set<string>();
  const captures = new Map<string, { id: string; finish: (value?: string) => void }>();
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let backoff = 1000;
  const emit = (event: PhoneBridgeEvent) => { for (const receive of listeners) receive(event); };
  function disconnect(id: string) {
    captures.get(id)?.finish();
    if (devices.delete(id)) emit({ type: 'disconnect', id });
  }
  function receive(frame: Record<string, unknown>) {
    const { type, id, name, platform, peerAddress, level, target } = frame;
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) return;
    if (type === 'connect' && !devices.has(id) && (platform === 'ios' || platform === 'android')) {
      devices.add(id);
      emit({ type, id, name: text(name).slice(0, 120) || 'Phone', platform,
        ...(typeof peerAddress === 'string' && isIP(peerAddress) ? { peerAddress } : {}) });
    } else if (type === 'disconnect') disconnect(id);
    else if (type === 'log' && devices.has(id) && (level === 'log' || level === 'warn' || level === 'error')) {
      emit({ type, id, level, message: text(frame.message), stack: text(frame.stack), componentStack: text(frame.componentStack) });
    } else if (type === 'capture' && typeof target === 'string') {
      const pending = captures.get(target);
      // phone-dev validates with phonePng at the shared native/USB boundary.
      if (pending?.id === id) pending.finish(typeof frame.data === 'string' && frame.data.length <= 5_333_336 ? frame.data : undefined);
    }
  }

  function connect(origin: string) {
    if (signal.aborted || socket || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) return;
    const client = new WebSocket(origin.replace('http:', 'ws:') + '/_expo/plugins/jenzi-phone/host');
    socket = client;
    let signed = false;
    const timeout = setTimeout(close, 4000);
    function close() {
      if (client !== socket) return;
      socket = undefined;
      clearTimeout(timeout);
      signal.removeEventListener('abort', close);
      if (client.readyState < WebSocket.CLOSING) client.close();
      for (const id of devices) disconnect(id);
      if (!signal.aborted) {
        retry = setTimeout(() => connect(origin), backoff);
        backoff = Math.min(30_000, backoff * 2);
      }
    }
    signal.addEventListener('abort', close, { once: true });
    client.addEventListener('error', close, { once: true });
    client.addEventListener('close', close, { once: true });
    client.addEventListener('message', ({ data }) => {
      if (signal.aborted || client !== socket || typeof data !== 'string' || data.length > 5_400_000) return;
      let frame;
      try { frame = JSON.parse(data); } catch { return; }
      if (!frame || typeof frame !== 'object') return;
      if (signed) {
        if (frame.type === 'ready') {
          clearTimeout(timeout);
          backoff = 1000;
        } else receive(frame);
        return;
      }
      if (typeof frame.challenge !== 'string' || !/^[a-f0-9-]{36}$/i.test(frame.challenge)) return;
      const proof = sign(null, Buffer.from(frame.challenge), privateKey).toString('base64');
      client.send(JSON.stringify({ proof }));
      signed = true;
    });
  }
  signal.addEventListener('abort', () => {
    clearTimeout(retry);
    for (const id of devices) disconnect(id);
    listeners.clear();
  }, { once: true });

  const bridge: PhoneBridge = {
    listen(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    capture(target, request) {
      return new Promise(resolve => {
        if (signal.aborted || request.aborted || !devices.has(target) || captures.has(target)
          || socket?.readyState !== WebSocket.OPEN) return resolve(undefined);
        const id = randomUUID();
        const abort = () => finish();
        const timeout = setTimeout(abort, 4000);
        function finish(value?: string) {
          clearTimeout(timeout);
          request.removeEventListener('abort', abort);
          captures.delete(target);
          resolve(value);
        }
        captures.set(target, { id, finish });
        request.addEventListener('abort', abort, { once: true });
        socket.send(JSON.stringify({ type: 'capture', target, id }));
      });
    },
  };
  return { bridge, connect, files: (face: string) => bridgeFiles(face, publicKey.export({ type: 'spki', format: 'pem' }).toString()) };
}
