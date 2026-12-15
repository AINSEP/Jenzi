import { useLayoutEffect, useRef, useState } from 'react';
import { AgentIcon } from '@jini-ai/ui';
import type { BlockedAgent } from './runtime-inventory';
import type { ChatDockPorts } from './ports';

// Jini 0.7.20 owns the composer footer and drops unavailable rows before rendering its radios.
// Attach explanations only to the dialog identified by this pane's own runtime trigger.
function useRuntimeMenu() {
  const anchor = useRef<HTMLSpanElement>(null);
  const [target, setTarget] = useState<Element | null>(null);
  useLayoutEffect(() => {
    const controls = anchor.current?.closest('.jini-chat-pane')?.querySelector('.jini-chat-pane__controls');
    if (!controls) return;
    let frame = 0;
    function sync() {
      cancelAnimationFrame(frame);
      const trigger = controls?.querySelector('.jini-runtime-trigger');
      const id = trigger?.getAttribute('aria-controls');
      if (!trigger || !id || trigger.getAttribute('aria-expanded') !== 'true') {
        setTarget(null);
        return;
      }
      const dialog = trigger.ownerDocument.getElementById(id);
      // The package measures the anchor before portalling an opened picker.
      if (!dialog) {
        frame = requestAnimationFrame(sync);
        return;
      }
      setTarget(dialog.querySelector('[role="radiogroup"]') ?? dialog);
    }
    const observer = new MutationObserver(sync);
    // The footer can mount after discovery or be replaced while switching chats.
    observer.observe(controls, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'aria-controls'] });
    sync();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);
  return { anchor, target };
}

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
