import { RemixIcon } from '@jini-ai/ui';
import { Button } from '@jini-ai/ui-kit/react';
import { useWorkspaceTerminal, type TerminalPort } from './hooks';
import './terminal.css';

export function WorkspaceTerminal({ appId, port }: { appId: string; port: TerminalPort }) {
  const { session, busy, error, output, open, command, setCommand, scrollback, running, closeTerminal, interrupt, submit } =
    useWorkspaceTerminal({ appId, port });

  return <form className="terminal" onSubmit={(event) => {
    event.preventDefault();
    submit();
  }}>
    <div className="terminal-header">
      <label className="workbench-label" htmlFor="terminal-command"><RemixIcon name="terminal-box-line" size={15} /> Terminal</label>
      {session ? <span>
        {running && <Button variant="ghost" disabled={busy} onPress={interrupt}>Interrupt</Button>}
        <Button variant="ghost" disabled={busy} onPress={closeTerminal}>Close terminal</Button>
      </span> : <Button variant="ghost" disabled={busy} onPress={() => void open()}>{busy ? 'Opening…' : 'Open terminal'}</Button>}
    </div>
    {error && <p role="alert" className="page-error">{error}</p>}
    {session && <pre ref={scrollback} role="log" aria-live="off">{output || (running ? 'Waiting for the terminal…' : 'The terminal has stopped.')}</pre>}
    <div className="terminal-prompt" hidden={!running}>
      <RemixIcon name="arrow-right-s-line" size={16} />
      <input id="terminal-command" spellCheck={false} autoComplete="off" placeholder="Enter a command"
        disabled={!running || busy} value={command} onChange={(event) => setCommand(event.target.value)} />
    </div>
  </form>;
}
