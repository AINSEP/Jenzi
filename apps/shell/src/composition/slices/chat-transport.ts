import type { ChatDockPorts } from '@jenzi/chat/react';

const endpoint = '/api/tools/call';
function request(tool: string, input: object, stream: boolean, signal?: AbortSignal) {
  return { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Accept: stream ? 'text/event-stream' : 'application/json' },
    body: JSON.stringify({ tool, input }) };
}

function pauseReply(attempt: number, signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>(resolve => {
    const timer = setTimeout(done, Math.min(300 * 2 ** attempt, 15_000));
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

export function createChatTransport(browser: Pick<Window, 'fetch'>): ChatDockPorts['reply'] {
  return {
    request: (action, input, signal) => browser.fetch(endpoint, request('agent.reply.' + action, input, action === 'follow', signal)),
    pause: pauseReply,
    newId: () => crypto.randomUUID(),
    repair: { endpoint, fetch: (url, init) => browser.fetch(url, init) },
    repairRequest: input => request('agent.reply', input, true),
  };
}

// Looked up at each send, not bound here: the repair fixture swaps window.fetch to read the reply stream.
export const chatTransport: ChatDockPorts['reply'] = createChatTransport(globalThis);
