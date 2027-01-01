import type { AgentEvent, ChatRunStatus } from '@jini-ai/chat/core';
import { MAX_TOOL_TURNS_REASON } from '@jini-ai/chat/core/run-events';
import type { AgentReply, WindowEvent } from '../src/shared/contracts.ts';
import { streamReplyText, withoutReplySecrets, withoutToolSecrets } from './composition/reply-secrets.ts';

type Row = { owner: string; scope: string; thread: string; runId: string; status: ChatRunStatus; seq: number };
type Store = {
  byId(owner: string, runId: string, scope: string, thread: string): Row | undefined;
  frames(runId: string, after: number): { seq: number; kind: string; data: unknown }[];
  events(runId: string): AgentEvent[];
  rewrite(runId: string, change: (events: AgentEvent[]) => AgentEvent[]): void;
  checkpoint(runId: string, kind: 'status' | 'agent' | 'end', data: unknown, status?: Exclude<ChatRunStatus, 'queued'>): void;
};
type Publish = (kind: string, data: unknown, seq?: number, backlog?: boolean) => void;
type Effect = { kind: 'window' | 'workspace' | 'app'; data: unknown };
type Terminal = Exclude<ChatRunStatus, 'queued' | 'running'>;
const terminal = (status: ChatRunStatus): status is Terminal => status !== 'queued' && status !== 'running';
export const runReceipt = ({ runId, status }: Row) => ({ runId, status });

// AbortSignal.any preserves the winning reason across the shutdown and watchdog signals.
class OwnerStop extends DOMException {}
export const isOwnerStop = (signal: AbortSignal) => signal.aborted && signal.reason instanceof OwnerStop;

export function createChatRuns(store: Store, shutdown: AbortSignal, report: (error: unknown) => void) {
  const unconfirmed = new Set<string>();
  function reconcile(row: Row) {
    if (!unconfirmed.has(row.runId)) return;
    try {
      const current = store.byId(row.owner, row.runId, row.scope, row.thread);
      if (current && !terminal(current.status)) {
        store.checkpoint(row.runId, 'end', { status: 'failed', error: 'The reply could not be saved.' }, 'failed');
      }
      unconfirmed.delete(row.runId);
    } catch (error) { report(error); }
  }
  function status(row: Row) {
    if (!unconfirmed.has(row.runId)) return runReceipt(row);
    reconcile(row);
    return { ...runReceipt(store.byId(row.owner, row.runId, row.scope, row.thread) ?? row),
      unconfirmed: unconfirmed.has(row.runId) };
  }
  const active = new Map<string, {
    stop: AbortController; done: Promise<void>; changed: Set<() => void>;
    windowId?: string; effects: Effect[]; live?: Publish;
    link?: Extract<WindowEvent, { type: 'app-link' }>;
    landing?: Extract<WindowEvent, { type: 'navigate' | 'history' }>;
    superseded?: true;
    reviews: Map<string, WindowEvent>; reviewFollower?: Publish;
  }>();

  function launch(row: Row, windowId: string | undefined, run: (signal: AbortSignal, event: (ev: AgentEvent) => void,
    effect: (ev: WindowEvent) => void) => Promise<AgentReply>, release: () => void) {
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, shutdown]);
    const live: NonNullable<ReturnType<typeof active.get>> = {
      stop, done: Promise.resolve(), changed: new Set(), windowId, effects: [], reviews: new Map(),
    };
    if (windowId !== undefined) {
      // A newer turn owns automatic navigation for this window, including if it ends first.
      for (const older of active.values()) {
        if (older.windowId !== windowId) continue;
        older.superseded = true;
        delete older.landing;
      }
    }
    const key = row.runId;
    active.set(key, live);
    function persist(kind: 'status' | 'agent' | 'end', data: unknown,
      status?: Exclude<ChatRunStatus, 'queued'>) {
      store.checkpoint(key, kind, data, status);
      for (const wake of live.changed) wake();
    }
    function effect(kind: Effect['kind'], data: unknown) {
      if (live.live) live.live(kind, data);
      else if (live.windowId && live.effects.length < 128) live.effects.push({ kind, data });
    }
    // Admission has already committed. Starting on the next turn does not bind to the HTTP signal.
    live.done = new Promise<void>(resolve => setImmediate(resolve)).then(async () => {
      let result: AgentReply;
      let sawText = false;
      let capped = false;
      let section = { kind: 'text' as 'text' | 'thinking', redactor: streamReplyText() };
      const publish = (text: string) => {
        if (text) persist('agent', { kind: section.kind, text });
      };
      const startSection = (kind: typeof section.kind) => {
        publish(section.redactor.flush());
        section = { kind, redactor: streamReplyText() };
      };
      const agent = (event: AgentEvent) => {
        if (event.kind === 'status' && event.code === MAX_TOOL_TURNS_REASON) capped = true;
        if (event.kind !== 'text' && event.kind !== 'thinking') {
          // Save held text before the step that followed it. The saved reply is cleaned in the same sections.
          if (event.kind !== 'status') startSection('text');
          persist('agent', withoutToolSecrets(event));
          return;
        }
        if (event.kind !== section.kind) startSection(event.kind);
        if (event.kind === 'text' && event.text) sawText = true;
        publish(section.redactor.push(event.text));
      };
      let landing: typeof live.landing | typeof live.link;
      try {
        signal.throwIfAborted();
        persist('status', { status: 'running' }, 'running');
        result = await run(signal, agent, event => {
          if (event.type === 'navigate' || event.type === 'history' || event.type === 'app-link') landing = event;
          else if (event.type === 'confirmation') {
            // Only outstanding reviews survive a broken follower. No tokens in the durable transcript.
            if (event.html) live.reviews.set(event.token, event);
            else live.reviews.delete(event.token);
            live.reviewFollower?.('window', event);
          }
          else effect('window', event);
        });
      } catch (error) {
        if (!signal.aborted) report(error);
        result = { text: '', error: 'Jenzi could not finish this reply.' };
      }
      // A Stop on a capped reply ends it stopped, even when the engine finished first: no Continue.
      const status = stop.signal.aborted && (result.error || capped) ? 'canceled' : result.error ? 'failed' : 'succeeded';
      const error = shutdown.aborted && status === 'failed' ? 'The shell closed before this reply finished.' : result.error;
      // A commit that fails after the engine returned must still reach a terminal receipt.
      const failed = (cause: unknown) => {
        report(cause);
        try { persist('end', { status: 'failed', error: 'Jenzi could not finish this reply.' }, 'failed'); }
        catch (error) {
          unconfirmed.add(key);
          // A detached browser may never reconnect. Retry a bounded number of times without relaunching.
          for (const delay of [1000, 5000, 15000]) {
            setTimeout(() => { if (!shutdown.aborted) reconcile(row); }, delay).unref();
          }
          report(error);
        }
      };
      try {
        if (!sawText && result.text) agent({ kind: 'text', text: result.text });
        publish(section.redactor.flush());
      } catch (cause) { return failed(cause); }
      if (result.workspace) effect('workspace', result.workspace);
      if (result.app) effect('app', result.app);
      // A completed approval card is never delivered to a late follower.
      live.reviews.clear();
      // Before 'end', which builds the saved message from these events; covers failed and stopped replies.
      // A failed clean-up must still end the run. Report a fixed message: parse errors can quote reply text.
      try { store.rewrite(key, withoutReplySecrets); }
      catch (error) { report(new Error('Jenzi could not clean keys from a saved reply.', { cause: { name: (error as Error).name, code: (error as NodeJS.ErrnoException).code } })); }
      try { persist('end', { status, error }, status); }
      catch (cause) { return failed(cause); }
      if (landing && status === 'succeeded') {
        if (landing.type === 'app-link') live.link = landing;
        else if (!live.superseded) {
          if (live.live) live.live('window', landing);
          else if (live.windowId) live.landing = landing;
        }
      }
    }).catch(report).finally(() => {
      release();
      for (const wake of live.changed) wake();
      // A fast run can finish before the original browser opens its first follower.
      if (live.effects.length || live.link || live.landing) setTimeout(() => active.delete(key), 15_000).unref();
      else active.delete(key);
    });
    return live.done;
  }

  function attachWindow(live: NonNullable<ReturnType<typeof active.get>>, ownsEffects: boolean,
    reviewWindowId: string | undefined, send: Publish) {
    // Reopening a transcript must not replay navigation, app links or other window effects.
    if (ownsEffects) {
      live.live = send;
      for (const frame of live.effects.splice(0)) send(frame.kind, frame.data);
      if (live.landing) {
        send('window', live.landing);
        delete live.landing;
      }
    } else if (!reviewWindowId || reviewWindowId !== live.windowId) return;
    live.reviewFollower = send;
    for (const review of live.reviews.values()) send('window', review);
  }

  async function follow(row: Row, after: number, windowId: string | undefined, signal: AbortSignal, send: Publish, reviewWindowId?: string) {
    const { owner, runId, scope, thread } = row;
    const live = active.get(runId);
    const ownsEffects = windowId !== undefined && live?.windowId === windowId;
    try {
      if (live) attachWindow(live, ownsEffects, reviewWindowId, send);
      let replay = true;
      while (!signal.aborted) {
        reconcile(row);
        if (unconfirmed.has(runId)) {
          send('unconfirmed', { runId });
          return;
        }
        for (const frame of store.frames(runId, after)) {
          // A fast reply can finish before the caller follows. Deliver the link
          // after its transcript and only to that window, never as saved history.
          if (frame.kind === 'end' && ownsEffects && live?.live === send && live.link) {
            send('window', live.link);
            delete live.link;
          }
          send(frame.kind, frame.data, frame.seq, replay);
          after = frame.seq;
        }
        replay = false;
        const current = store.byId(owner, runId, scope, thread);
        if (!current || terminal(current.status) || !live) return;
        await new Promise<void>(resolve => {
          const wake = () => {
            live.changed.delete(wake);
            signal.removeEventListener('abort', wake);
            resolve();
          };
          live.changed.add(wake);
          signal.addEventListener('abort', wake, { once: true });
          if (signal.aborted) wake();
        });
        if (!active.has(runId) && !unconfirmed.has(runId) && !terminal(store.byId(owner, runId, scope, thread)?.status ?? 'failed')) return;
      }
    } finally {
      if (live?.live === send) live.live = undefined;
      if (live?.reviewFollower === send) live.reviewFollower = undefined;
    }
  }

  async function stop(row: Row) {
    const run = active.get(row.runId);
    if (!terminal(row.status)) run?.stop.abort(new OwnerStop('The owner stopped this reply.', 'AbortError'));
    await run?.done;
    reconcile(row);
    const receipt = store.byId(row.owner, row.runId, row.scope, row.thread);
    if (!receipt || !terminal(receipt.status)) return;
    const end = store.frames(row.runId, Math.max(0, receipt.seq - 1))[0]?.data as { error?: string } | undefined;
    return { ...runReceipt(receipt), error: end?.error, events: store.events(row.runId) };
  }

  async function stopAll() {
    const runs = [...active.values()];
    for (const run of runs) run.stop.abort(new OwnerStop('The owner stopped this reply.', 'AbortError'));
    await Promise.all(runs.map(run => run.done));
  }

  return { launch, follow, stop, stopAll, status };
}
