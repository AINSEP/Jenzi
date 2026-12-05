import { useEffect, useRef, useState } from 'react';
import { stripControlSequences } from '@jini-ai/core/text';
import { RemixIcon } from '@jini-ai/ui';
import { Button } from '@jini-ai/ui-kit/react';

type TerminalState = { id: string; status: 'running' | 'exited' };
const endpoint = '/api/terminals';

async function terminalRequest<T>(path: string, method: 'POST' | 'DELETE', value?: object): Promise<T> {
  const response = await fetch(endpoint + path, {
    method, keepalive: method === 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message ?? 'The terminal request failed.');
  return result;
}

/** Send command lines and display bounded scrollback from Jini's PTY routes. */
export function WorkspaceTerminal({ appId }: { appId: string }) {
  const [session, setSession] = useState<TerminalState | null>(null);
  const [command, setCommand] = useState('');
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const mounted = useRef(false);
  const scrollback = useRef<HTMLPreElement>(null);
  const id = session?.id;
  const running = session?.status === 'running';

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!id) return;
    const path = `/${encodeURIComponent(id)}`;
    const stream = new EventSource(`${endpoint}${path}/stream`);
    stream.addEventListener('data', (event: MessageEvent<string>) => {
      const frame = JSON.parse(event.data) as { data: { data: string } };
      // The input is line-oriented, so hide ANSI cursor commands in the text log.
      const text = stripControlSequences({ text: frame.data.data });
      setOutput((previous) => (previous + text).slice(-32_000));
    });
    stream.addEventListener('exit', () => {
      stream.close();
      setSession({ id, status: 'exited' });
    });
    return () => {
      stream.close();
      void terminalRequest(path, 'DELETE').catch(() => {});
    };
  }, [id]);
  useEffect(() => {
    if (scrollback.current) scrollback.current.scrollTop = scrollback.current.scrollHeight;
  }, [output]);

  async function open() {
    setOpening(true);
    setError('');
    try {
      const next = await terminalRequest<TerminalState>('', 'POST', { resourceRef: appId });
      if (!mounted.current) {
        await terminalRequest(`/${encodeURIComponent(next.id)}`, 'DELETE');
        return;
      }
      setOutput('');
      setSession(next);
    } catch (failure) {
      if (mounted.current) setError((failure as Error).message);
    } finally {
      if (mounted.current) setOpening(false);
    }
  }

  function send(data: string) {
    if (!id || !running) return;
    void terminalRequest<{ ok: boolean }>(`/${encodeURIComponent(id)}/stdin`, 'POST', { data }).then(({ ok }) => {
      if (!ok) setError('The terminal session has ended.');
    }).catch((failure: Error) => setError(failure.message));
  }

  return <form className="terminal" onSubmit={(event) => {
    event.preventDefault();
    send(command + '\r');
    setCommand('');
  }}>
    <div className="terminal-header">
      <label className="workbench-label" htmlFor="terminal-command"><RemixIcon name="terminal-box-line" size={15} /> Terminal</label>
      {running ? <Button variant="ghost" onPress={() => send('\x03')}>Interrupt</Button>
        : <Button variant="ghost" disabled={opening} onPress={() => void open()}>{opening ? 'Opening…' : 'Open terminal'}</Button>}
    </div>
    {error && <p role="alert" className="page-error">{error}</p>}
    {session && <pre ref={scrollback} role="log" aria-live="off">{output || (running ? 'Waiting for shell…' : 'Shell exited.')}</pre>}
    <div className="terminal-prompt" hidden={!running}>
      <RemixIcon name="arrow-right-s-line" size={16} />
      <input id="terminal-command" spellCheck={false} autoComplete="off" placeholder="Enter a shell command"
        disabled={!running} value={command} onChange={(event) => setCommand(event.target.value)} />
    </div>
  </form>;
}
