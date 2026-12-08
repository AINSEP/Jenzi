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
function release(lease: SessionLease, port: TerminalPort) {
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

/** Shell-local ownership only. The Jini daemon owns the PTY, output cursors and replay. */
export function useWorkbenchTerminal(appId: string, port: TerminalPort) {
  const [session, setSession] = useState<TerminalState | null>(null);
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const owner = useRef<{ pending: boolean; lease?: SessionLease } | null>(null);

  useEffect(() => {
    const mounted = { pending: false } as NonNullable<typeof owner.current>;
    owner.current = mounted;
    return () => {
      owner.current = null;
      if (!mounted.lease) return;
      mounted.lease.stream.close();
      void release(mounted.lease, port).catch(() => {});
    };
  }, [appId, port]);

  async function open() {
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
  }

  async function close() {
    const mounted = owner.current;
    const lease = mounted?.lease;
    if (!mounted || !lease || mounted.pending) return;
    mounted.pending = true;
    setBusy(true);
    setError('');
    try {
      if (!lease.ignoreExit) await release(lease, port);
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
  }

  async function send(data: string) {
    const mounted = owner.current;
    const lease = mounted?.lease;
    if (!mounted || !lease || lease.ignoreExit || mounted.pending) return;
    try {
      const { ok } = await port.write(lease.id, data);
      if (!ok) throw new Error('The terminal session has ended.');
    } catch (cause) {
      if (owner.current === mounted && mounted.lease === lease) setError((cause as Error).message);
    }
  }

  return { session, busy, error, output, open, close, send };
}

export type TerminalAction = 'open' | 'close' | 'interrupt';
// As with the assistant-prompt bus, this is local to the window. Terminal actions are only
// delivered to the current Workbench, and are not replayed to a later app or restored page.
const actionListeners = new Map<string, (action: TerminalAction) => void>();
export function publishTerminalAction(appId: string, action: TerminalAction) {
  actionListeners.get(appId)?.(action);
}
export function subscribeTerminalAction(appId: string, listener: (action: TerminalAction) => void) {
  actionListeners.set(appId, listener);
  return () => { if (actionListeners.get(appId) === listener) actionListeners.delete(appId); };
}
