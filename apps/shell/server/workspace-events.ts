import { appIdPattern } from '../src/shared/contracts.ts';
import type { Subscription, Update } from '../src/shared/workspace-stream.ts';
import { BadRequest } from './project-tools.ts';

type Publish = (value: unknown, cursor?: number) => void;
type Watch = (topic: Subscription, send: Publish) => (() => void) | Promise<() => void>;

const uuid = (text: unknown) => typeof text === 'string' && appIdPattern.test(text);

function validAppSubscription({ id, topic, viewId }: Subscription) {
  if (!uuid(id)) return false;
  if (topic === 'preview' || topic === 'preview-shot') return uuid(viewId);
  return topic === 'published' || topic === 'approvals' || topic === 'local-server';
}

function valid(value: unknown): value is Subscription {
  if (!value || typeof value !== 'object') return false;
  const subscription = value as Subscription;
  const { key, id, windowId, topic, after } = subscription;
  if (!uuid(key) || !uuid(windowId) || typeof id !== 'string') return false;
  if (topic !== 'terminal') return validAppSubscription(subscription);
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id) && (after === undefined || Number.isSafeInteger(after) && after >= 0);
}

export async function watchWorkspaceEvents(raw: unknown, signal: AbortSignal, watch: Watch,
  open: () => { send: (kind: string, data: Update) => void; close: () => Promise<void> },
  report?: (error: unknown) => void) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 96 || !raw.every(valid) ||
      new Set(raw.map(item => item.key)).size !== raw.length) throw new BadRequest('Invalid workspace subscription.');
  signal.throwIfAborted();
  const stream = open();
  const cleanup: (() => void)[] = [];
  try {
    // A stale app may disappear while another window still has a live review.
    // Do not let one removed subscription tear down every tab's connection.
    await Promise.all(raw.map(async item => {
      const publish: Publish = (value, cursor) => {
        if (!signal.aborted) stream.send('update', { key: item.key, value, cursor });
      };
      try { cleanup.push(await watch(item, publish)); }
      catch (error) {
        // A removed app is expected. Anything else leaves this subscription silent, so it needs a reason.
        if (!signal.aborted && (error as NodeJS.ErrnoException)?.code !== 'ENOENT') report?.(error);
        if (item.topic === 'approvals') publish([]);
      }
    }));
    if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
  } finally {
    for (const close of cleanup) {
      try { close(); }
      catch (error) { console.warn('[Jenzi] Could not release a workspace watcher.', error); }
    }
    await stream.close();
  }
}
