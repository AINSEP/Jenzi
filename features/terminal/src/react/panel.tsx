import { RemixIcon } from '@jini-ai/ui';
import { Button } from '@jini-ai/ui-kit/react';
import { useWorkspaceTerminal, type TerminalPort } from './hooks';
import './terminal.css';

/** A status-bar toggle and, once a shell is open, a drawer above it. The host lays out both. */
export function WorkspaceTerminal({ appId, port }: { appId: string; port: TerminalPort }) {
  const { session, busy, error, output, expanded, toggle, command, setCommand, scrollback, running, closeTerminal, interrupt, submit, dock } =
    useWorkspaceTerminal({ appId, port });
  const label = busy && !session ? 'Opening…' : !session ? 'Open terminal' : expanded ? 'Hide terminal' : 'Show terminal';

  return <div className="terminal-dock" ref={dock}>
    {/* A worded button, not the kit's IconButton: that one is an icon-only square and stacks the word under the icon. */}
    <Button variant="ghost" className="terminal-toggle" disabled={busy && !session}
      onPress={toggle} attrs={{ 'aria-expanded': expanded, 'aria-label': label }}>
      <RemixIcon name="terminal-box-line" size={16} /> Terminal
    </Button>
    {(session || error) && <form className={session ? 'terminal is-open' : 'terminal'} aria-label="Terminal"
      hidden={!!session && !expanded} onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}>
      {session && <div className="terminal-header">
        {running && <Button variant="ghost" disabled={busy} onPress={interrupt}>Interrupt</Button>}
        <Button variant="ghost" disabled={busy} onPress={closeTerminal}>Close terminal</Button>
      </div>}
      {error && <p role="alert" className="page-error">{error}</p>}
      {session && <pre ref={scrollback} role="log" aria-live="off">{output || (running ? 'Waiting for the terminal…' : 'The terminal has stopped.')}</pre>}
      <div className="terminal-prompt" hidden={!running}>
        <input aria-label="Terminal command" spellCheck={false} autoComplete="off" placeholder="Enter a command"
          disabled={!running || busy} value={command} onChange={(event) => setCommand(event.target.value)} />
      </div>
    </form>}
  </div>;
}
