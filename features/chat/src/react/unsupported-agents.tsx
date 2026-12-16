import { AgentIcon } from '@jini-ai/ui';
import type { BlockedAgent } from './runtime-inventory';
import type { ChatDockPorts } from './ports';
import { useRuntimeMenu } from './hooks';

// Jini 0.7.20 owns the composer footer and drops unavailable rows before rendering its radios.

/** Keep unsupported agents out of the selectable inventory, including keyboard and automatic selection. */
export function UnsupportedAgents({ rows, createPortal }: Pick<ChatDockPorts, 'createPortal'> & { rows: readonly BlockedAgent[] }) {
  const { anchor, target } = useRuntimeMenu();
  return <>
    <span hidden ref={anchor} />
    {target && createPortal(rows.map(row => <div className="jini-runtime-agent-row" key={row.id}>
      <button type="button" className="jini-runtime-agent" role="radio" aria-checked={false} disabled>
        <AgentIcon id={row.id} size={20} className="jini-runtime-agent-icon" />
        <span className="jini-runtime-agent__copy">
          <strong>{row.name}</strong>
          <span style={{ whiteSpace: 'normal' }}>Detected, not supported yet. {row.reason}</span>
        </span>
      </button>
    </div>), target)}
  </>;
}
