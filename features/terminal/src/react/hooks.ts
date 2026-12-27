import { useEffect, useRef, useState } from 'react';
import { stripControlSequences } from '@jini-ai/core/text';

type TerminalState = { id: string; status: 'running' | 'exited' };
export interface TerminalPort {
  open(appId: string): Promise<TerminalState>;
  close(id: string): Promise<{ ok: boolean }>;
  write(id: string, data: string): Promise<{ ok: boolean }>;
  connect(id: string): {
    close(): void;
    listen(onData: (text: string) => void, onExit: () => void): void;
  };
}

type SessionLease = { id: string; stream: ReturnType<TerminalPort['connect']>; ignoreExit?: boolean; closing?: Promise<void> };
function release({ lease, port }: { lease: SessionLease; port: TerminalPort }) {
  lease.closing ??= port.close(lease.id)
    .then(({ ok }) => {
      if (!ok && !lease.ignoreExit) throw new Error('The terminal did not close.');
      lease.stream.close();
    })
    .catch((cause: unknown) => {
      lease.closing = undefined;
      throw cause;
    });
  return lease.closing;
}

function useTerminalOwner({ appId, port }: { appId: string; port: TerminalPort }) {
  const owner = useRef<{ pending: boolean; lease?: SessionLease } | null>(null);

  useEffect(() => {
    const mounted = { pending: false } as NonNullable<typeof owner.current>;
    owner.current = mounted;
    return () => {
      owner.current = null;
      if (!mounted.lease) return;
      mounted.lease.stream.close();
      void release({ lease: mounted.lease, port }).catch(() => {});
    };
  }, [appId, port]);

  return owner;
}

type TerminalOwner = ReturnType<typeof useTerminalOwner>;
type TerminalWriters = {
  setSession: (state: TerminalState | null) => void;
  setOutput: (output: string | ((previous: string) => string)) => void;
  setError: (error: string) => void;
  setBusy: (busy: boolean) => void;
};

function bindTerminalOpen({ owner, port, appId, writers }: { owner: TerminalOwner; port: TerminalPort; appId: string; writers: TerminalWriters }) {
  const { setSession, setOutput, setError, setBusy } = writers;
  return async function open() {
    const mounted = owner.current;
    if (!mounted || mounted.pending || mounted.lease) return;
    mounted.pending = true;
    setBusy(true);
    setError('');
    try {
      const next = await port.open(appId);
      if (owner.current !== mounted) {
        await port.close(next.id);
        return;
      }
      const stream = port.connect(next.id);
      const lease: SessionLease = { id: next.id, stream };
      mounted.lease = lease;
      setOutput('');
      setSession(next);
      stream.listen(data => {
        if (owner.current !== mounted || mounted.lease !== lease) return;
        const text = stripControlSequences({ text: data });
        setOutput(previous => (previous + text).slice(-32_000));
      }, () => {
        stream.close();
        lease.ignoreExit = true;
        if (owner.current === mounted && mounted.lease === lease) {
          setSession({ id: next.id, status: 'exited' });
        }
      });
    } catch (cause) {
      if (owner.current === mounted) setError((cause as Error).message);
    } finally {
      mounted.pending = false;
      if (owner.current === mounted) setBusy(false);
    }
  };
}

function bindTerminalClose({ owner, port, writers }: { owner: TerminalOwner; port: TerminalPort; writers: TerminalWriters }) {
  const { setSession, setOutput, setError, setBusy } = writers;
  return async function close() {
    const mounted = owner.current;
    const lease = mounted?.lease;
    if (!mounted || !lease || mounted.pending) return;
    mounted.pending = true;
    setBusy(true);
    setError('');
    try {
      if (!lease.ignoreExit) await release({ lease, port });
      if (owner.current !== mounted) return;
      mounted.lease = undefined;
      setSession(null);
      setOutput('');
    } catch (cause) {
      if (owner.current === mounted) setError((cause as Error).message);
    } finally {
      mounted.pending = false;
      if (owner.current === mounted) setBusy(false);
    }
  };
}

function bindTerminalSend({ owner, port, writers }: { owner: TerminalOwner; port: TerminalPort; writers: TerminalWriters }) {
  const { setError } = writers;
  return async function send(data: string) {
    const mounted = owner.current;
    const lease = mounted?.lease;
    if (!mounted || !lease || lease.ignoreExit || mounted.pending) return;
    try {
      const { ok } = await port.write(lease.id, data);
      if (!ok) throw new Error('The terminal session has ended.');
    } catch (cause) {
      if (owner.current === mounted && mounted.lease === lease) setError((cause as Error).message);
    }
  };
}

/** Shell-local ownership only. The Jini daemon owns the PTY, output cursors and replay. */
function useWorkbenchTerminal({ appId, port }: { appId: string; port: TerminalPort }) {
  const [session, setSession] = useState<TerminalState | null>(null);
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const owner = useTerminalOwner({ appId, port });
  const writers = { setSession, setOutput, setError, setBusy };
  const open = bindTerminalOpen({ owner, port, appId, writers });
  const close = bindTerminalClose({ owner, port, writers });
  const send = bindTerminalSend({ owner, port, writers });
  return { session, busy, error, output, open, close, send };
}

export function useWorkspaceTerminal({ appId, port }: { appId: string; port: TerminalPort }) {
  const { session, busy, error, output, open, close, send } = useWorkbenchTerminal({ appId, port });
  const [command, setCommand] = useState('');
  const scrollback = useRef<HTMLPreElement>(null);
  const running = session?.status === 'running';
  // Hiding the drawer keeps the shell running; opening it again, by hand or by the assistant, shows it.
  const [collapsed, setCollapsed] = useState(false);
  const expanded = !!session && !collapsed;

  function openTerminal() { setCollapsed(false); void open(); }
  // Opening disables the toggle and closing removes its button; either would drop focus on the page.
  const dock = useRef<HTMLDivElement>(null);
  const focusNext = useRef<'.terminal-toggle' | '.terminal-prompt input'>(undefined);
  function toggle() {
    if (session) { setCollapsed(hidden => !hidden); return; }
    focusNext.current = '.terminal-prompt input';
    openTerminal();
  }
  function closeTerminal() { setCommand(''); void close(); }
  function closeFromButton() { focusNext.current = '.terminal-toggle'; closeTerminal(); }
  useEffect(() => {
    const wanted = focusNext.current;
    if (!wanted || busy || (wanted === '.terminal-toggle') === !!session) return;
    focusNext.current = undefined;
    const active = document.activeElement;
    if (active === document.body || dock.current?.contains(active)) dock.current?.querySelector<HTMLElement>(wanted)?.focus();
  }, [busy, session]);
  function interrupt() { void send('\x03'); }
  function submit() {
    if (!running || busy) return;
    void send(command + '\r');
    setCommand('');
  }

  useEffect(() => subscribeTerminalAction({ appId, listener: action => {
    if (action === 'open') openTerminal();
    else if (action === 'close') closeTerminal();
    else if (action === 'interrupt') interrupt();
  } }), [appId, open, close, send]);

  useEffect(() => {
    if (scrollback.current) scrollback.current.scrollTop = scrollback.current.scrollHeight;
  }, [output, expanded]);

  return { session, busy, error, output, expanded, toggle, command, setCommand, scrollback, running, closeTerminal: closeFromButton, interrupt, submit, dock };
}

export type TerminalAction = 'open' | 'close' | 'interrupt';
// As with the assistant-prompt bus, this is local to the window. An `open` for a Workbench that is
// not showing waits for it; `close` and `interrupt` only reach a showing one and cancel that wait.
const actionListeners = new Map<string, (action: TerminalAction) => void>();
const pendingOpens = new Set<string>();
/** False when that app's Workbench is not showing, so the caller can show it. */
export function publishTerminalAction({ appId, action }: { appId: string; action: TerminalAction }) {
  const listener = actionListeners.get(appId);
  if (listener) listener(action);
  else if (action === 'open') pendingOpens.add(appId);
  else pendingOpens.delete(appId);
  return !!listener;
}
function subscribeTerminalAction({ appId, listener }: { appId: string; listener: (action: TerminalAction) => void }) {
  actionListeners.set(appId, listener);
  // Deferred, so a subscription that is replaced at once does not consume the waiting open.
  if (pendingOpens.has(appId)) queueMicrotask(() => {
    if (actionListeners.get(appId) === listener && pendingOpens.delete(appId)) listener('open');
  });
  return () => { if (actionListeners.get(appId) === listener) actionListeners.delete(appId); };
}
