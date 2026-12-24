import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';

export type Subscription = {
  key: string; id: string; windowId: string; viewId?: string;
  topic: 'preview' | 'published' | 'approvals' | 'terminal' | 'local-server' | 'preview-shot';
  previewVisible?: boolean;
  after?: number;
};
export type Update = { key: string; value: unknown; cursor?: number };

// The worker sends one current set. Replacing a stream replays snapshots and
// terminal cursors, never actions. A closed port cannot receive another port's data.
export function createWorkspaceStream() {
  const clients = new Map<string, { subscription: Subscription; send: (update: Update | null) => void }>();
  let active: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = 400;
  function schedule(ms: number) {
    clearTimeout(timer);
    active?.abort();
    if (clients.size) timer = setTimeout(() => void connect(), ms);
  }
  async function connect() {
    active = new AbortController();
    const { signal } = active;
    const subscriptions = [...clients.values()].map(row => row.subscription);
    try {
      const response = await fetch('/api/workspace-events', { method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ subscriptions }) });
      if (signal.aborted) return;
      if (response.status === 403) {
        // Some launchers add the local session only on main-document requests.
        for (const client of clients.values()) client.send(null);
        return;
      }
      if (!response.ok || !response.body) throw new Error('Workspace updates unavailable.');
      const source = response.body as ReadableStream<Uint8Array> & AsyncIterable<Uint8Array>;
      for await (const frame of decodeSseStream({ source })) {
        if (signal.aborted) return;
        if (frame.event !== 'update') continue;
        const update: Update = JSON.parse(frame.data);
        const client = clients.get(update.key);
        if (!client) continue;
        if (update.cursor !== undefined) client.subscription.after = update.cursor;
        delay = 400;
        client.send(update);
      }
    } catch { /* The next connection restores the current subscriptions. */ }
    if (!signal.aborted) {
      schedule(delay);
      delay = Math.min(delay * 2, 15_000);
    }
  }
  return (subscription: Subscription, send: (update: Update | null) => void) => {
    clients.set(subscription.key, { subscription, send });
    schedule(20);
    return () => { clients.delete(subscription.key); schedule(20); };
  };
}
