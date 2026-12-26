import { randomUUID } from 'node:crypto';
import { ToolInputError } from '@jini-ai/core';
import { localServerLanAddress, prepareLocalServer } from './local-server-entry.ts';
import { openLocalListener } from './local-server-http.ts';
import type { PortPlan } from './port-plan.ts';
import type { AgentToolScope } from './project-tools.ts';

type Send = (value: unknown) => void;
type Listener = Awaited<ReturnType<typeof openLocalListener>>;
type Session = {
  id: string; windowId: string; sessionId: string; entry: string; source: string;
  ready: (ok: boolean) => void;
  disconnect?: NodeJS.Timeout; expiry?: NodeJS.Timeout;
  binding?: Promise<Listener>; listener?: Listener;
};

const unavailable = () => new ToolInputError({ message: 'Open this app in the Workbench and use its app chat to manage a local server.' });
const stale = () => new ToolInputError({ message: 'That local server is no longer current. Check status in this app.' });

/** The listener belongs to one open workspace, never the model or a detached process.
 * Only its authenticated shell stream can receive source and answer requests. */
export function createManagedServer(portPlan: PortPlan, lanAddress = localServerLanAddress) {
  const sessions = new Map<string, Session>();
  const streams = new Map<string, Send>();
  const opening = new Map<string, AbortController>();
  let closed = false;
  let changed: ((id: string) => void) | undefined;
  const audience = (id: string, windowId: string) => id + '/' + windowId;
  function publish(session: Session, frame: Record<string, unknown>) {
    streams.get(audience(session.id, session.windowId))?.({ sessionId: session.sessionId, ...frame });
  }
  function status(session?: Session) {
    return session?.listener ? { running: true, entry: session.entry, sessionId: session.sessionId,
      url: session.listener.url } : { running: false };
  }
  function snapshot(session: Session) {
    if (session.listener) publish(session, { type: 'running', ...status(session) });
    else publish(session, { type: 'start', source: session.source, entry: session.entry });
  }

  async function stop(session: Session) {
    if (sessions.get(session.id) !== session) return;
    sessions.delete(session.id);
    clearTimeout(session.disconnect);
    clearTimeout(session.expiry);
    session.ready(false);
    const closing = session.binding?.then(listener => listener.close(), () => {});
    publish(session, { type: 'stopped' });
    if (session.listener) changed?.(session.id);
    await closing;
  }

  function watch(id: string, windowId: string, send: Send) {
    const key = audience(id, windowId);
    streams.set(key, send);
    const existing = sessions.get(id);
    if (existing?.windowId === windowId) {
      clearTimeout(existing.disconnect);
      snapshot(existing);
    } else send({ type: 'idle' });
    return () => {
      if (streams.get(key) !== send) return;
      streams.delete(key);
      const session = sessions.get(id);
      // Workspace SSE is multiplexed. Adding or removing another subscription
      // briefly replaces the entire stream without closing the owner tab.
      if (session?.windowId === windowId) session.disconnect = setTimeout(() => void stop(session), 4000);
    };
  }

  async function answer(input: Record<string, unknown>) {
    const session = typeof input.id === 'string' ? sessions.get(input.id) : undefined;
    if (!session || session.windowId !== input.windowId || session.sessionId !== input.sessionId) return { ok: false };
    switch (input.type) {
      case 'ready': session.ready(true); break;
      case 'failed':
      case 'stop': await stop(session); break;
      case 'response': return { ok: session.listener?.respond(input) === true };
      default: return { ok: false };
    }
    return { ok: true };
  }

  async function start(id: string, windowId: string, signal: AbortSignal,
    { entry, source, host }: Awaited<ReturnType<typeof prepareLocalServer>>) {
    signal.throwIfAborted();
    if (closed || !streams.has(audience(id, windowId))) throw unavailable();
    let ready!: (ok: boolean) => void;
    const boot = new Promise<boolean>(resolve => { ready = resolve; });
    const session: Session = { id, windowId, sessionId: randomUUID(), entry, source, ready };
    sessions.set(id, session);
    const abort = () => ready(false);
    const timeout = setTimeout(abort, 10_000);
    signal.addEventListener('abort', abort, { once: true });
    try {
      snapshot(session);
      if (!await boot) throw new ToolInputError({ message: 'The app worker did not start. Export a default object with a fetch(request) handler.' });
      signal.throwIfAborted();
      if (sessions.get(id) !== session || !streams.has(audience(id, windowId))) throw unavailable();
      session.binding = openLocalListener(portPlan, host, frame => publish(session, frame), () => void stop(session));
      const listener = await session.binding;
      signal.throwIfAborted();
      if (sessions.get(id) !== session) throw stale();
      session.listener = listener;
      session.expiry = setTimeout(() => void stop(session), 8 * 60 * 60 * 1000);
      snapshot(session);
      changed?.(id);
      return status(session);
    } catch (error) {
      await stop(session).catch(cleanup => console.error('Could not stop the local server.', cleanup));
      if (error instanceof ToolInputError || signal.aborted) throw error;
      throw new ToolInputError({ message: 'Could not open the local server. Check the network and available Jenzi ports.' });
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    }
  }

  async function manage(id: string, args: Record<string, unknown>, scope: AgentToolScope,
    readSource: Parameters<typeof prepareLocalServer>[3], signal: AbortSignal) {
    const { windowId, pageContext } = scope;
    if (!windowId || pageContext?.page !== 'workspace' || pageContext.appId !== id || closed) throw unavailable();
    const current = sessions.get(id);
    const owned = current?.windowId === windowId ? current : undefined;
    if (args.action === 'status') return status(owned);
    if (args.action === 'stop') {
      if (!owned || owned.sessionId !== args.sessionId) throw stale();
      await stop(owned);
      return { running: false };
    }
    if (args.action !== 'start' || Object.keys(args).some(key => !['action', 'entry', 'access'].includes(key))) throw stale();
    if (current || opening.has(id)) throw new ToolInputError({ message: 'Stop the existing server in its app window before starting another.' });
    if (!streams.has(audience(id, windowId))) throw unavailable();
    // Trash and shutdown can race the compiler or an unanswered LAN card,
    // before a session exists to close.
    const lifetime = new AbortController();
    const launch = AbortSignal.any([signal, lifetime.signal]);
    opening.set(id, lifetime);
    try {
      const prepared = await prepareLocalServer(id, args, scope, readSource, lanAddress, launch);
      return await start(id, windowId, launch, prepared);
    } finally { opening.delete(id); }
  }
  return { watch, answer, manage,
    origin: (id: string) => sessions.get(id)?.listener?.origin,
    onOriginChange(callback: (id: string) => void) { changed = callback; },
    async remove(id: string) {
      opening.get(id)?.abort();
      const session = sessions.get(id);
      if (session) await stop(session);
    },
    async close() {
      closed = true;
      for (const pending of opening.values()) pending.abort();
      await Promise.all([...sessions.values()].map(stop));
      streams.clear();
    },
  };
}
