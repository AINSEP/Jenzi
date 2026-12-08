import { useEffect, useRef, useState } from 'react';
import { RemixIcon } from '@jini-ai/ui';
import { Button } from '@jini-ai/ui-kit/react';
import { subscribeTerminalAction, useWorkbenchTerminal, type TerminalPort } from './hooks';
import './terminal.css';

export function WorkspaceTerminal({ appId, port }: { appId: string; port: TerminalPort }) {
  const { session, busy, error, output, open, close, send } = useWorkbenchTerminal(appId, port);
  const [command, setCommand] = useState('');
  const scrollback = useRef<HTMLPreElement>(null);
  const running = session?.status === 'running';

  useEffect(() => subscribeTerminalAction(appId, action => {
    if (action === 'open') void open();
    else if (action === 'close') { setCommand(''); void close(); }
    else if (action === 'interrupt') void send('\x03');
  }), [appId, open, close, send]);

  useEffect(() => {
    if (scrollback.current) scrollback.current.scrollTop = scrollback.current.scrollHeight;
  }, [output]);

  return <form className="terminal" onSubmit={(event) => {
    event.preventDefault();
    if (!running || busy) return;
    void send(command + '\r');
    setCommand('');
  }}>
    <div className="terminal-header">
      <label className="workbench-label" htmlFor="terminal-command"><RemixIcon name="terminal-box-line" size={15} /> Terminal · line mode</label>
      {session ? <span>
        {running && <Button variant="ghost" disabled={busy} onPress={() => void send('\x03')}>Interrupt</Button>}
        <Button variant="ghost" disabled={busy} onPress={() => { setCommand(''); void close(); }}>Close terminal</Button>
      </span> : <Button variant="ghost" disabled={busy} onPress={() => void open()}>{busy ? 'Opening…' : 'Open terminal'}</Button>}
    </div>
    {error && <p role="alert" className="page-error">{error}</p>}
    {session && <pre ref={scrollback} role="log" aria-live="off">{output || (running ? 'Waiting for shell…' : 'Shell exited.')}</pre>}
    <div className="terminal-prompt" hidden={!running}>
      <RemixIcon name="arrow-right-s-line" size={16} />
      <input id="terminal-command" spellCheck={false} autoComplete="off" placeholder="Enter a shell command"
        disabled={!running || busy} value={command} onChange={(event) => setCommand(event.target.value)} />
    </div>
  </form>;
}
