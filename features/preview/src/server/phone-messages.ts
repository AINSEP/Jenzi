import type { PhoneControl } from '../contract.ts';

type Message = Exclude<PhoneControl['action'], 'openDebugger' | 'capture'>;

/** Expo's v2 /message socket permits client broadcasts for reload and devMenu only.
 * For sendDevCommand, getpeers gives each RN client its own socket address. */
export function sendPhoneMessage(origin: string, action: Message, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(origin.replace('http:', 'ws:') + '/message');
    let finished = false;
    function finish(sent = false) {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', cancel);
      socket.close();
      if (sent) resolve();
      else reject(new Error('Expo Go did not accept a command.'));
    }
    const cancel = () => finish();
    const send = (body: object) => socket.send(JSON.stringify({ version: 2, ...body }));
    signal.addEventListener('abort', cancel, { once: true });
    socket.addEventListener('error', cancel, { once: true });
    socket.addEventListener('close', cancel, { once: true });
    socket.addEventListener('open', () => {
      if (finished) return;
      if (action === 'reload' || action === 'devMenu') {
        send({ method: action });
        finish(true);
      } else send({ method: 'getpeers', id: 1, target: 'server' });
    });
    socket.addEventListener('message', ({ data }) => {
      if (finished || typeof data !== 'string' || data.length > 128_000) return;
      let reply;
      try { reply = JSON.parse(data); } catch { return; }
      if (reply?.version !== 2 || reply.id !== 1 || !reply.result || typeof reply.result !== 'object') return;
      let sent = false;
      for (const [target, query] of Object.entries(reply.result)) {
        if (typeof query !== 'string') continue;
        const peer = new URLSearchParams(query);
        // Android passes the current dev support manager's Java class name as clientid.
        const android = peer.has('clientid') && peer.has('app') && peer.has('device');
        if (peer.get('role') !== 'ios' && !android) continue;
        send({ target, method: 'sendDevCommand', params: { name: action } });
        sent = true;
      }
      finish(sent);
    });
  });
}
