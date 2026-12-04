import type { RefObject } from 'react';
import { Close } from './icons';

/**
 * The assistant sidebar `../App.tsx`'s `ChatFab` opens — an OVERLAY above whatever tab is active
 * (the Projects grid, or an embedded project view), unlike Vibecoding's chat panel, which is inline in
 * that app's shell grid with no overlap to avoid (see `apps/vibecoding/src/App.tsx`'s own comment on
 * `ChatFab` for that contrast). This is Tovu's situation instead — its `AssistantDock`/`ChatFab`
 * pair is what `../App.hooks.ts`'s clearance math (`assistantDockWidthPx`) and `styles/app.css`'s
 * `.chat-fab` offset rule are ported from.
 *
 * **No backend exists for this yet, and none is invented here.** This assistant is scoped above
 * every project (fleet-wide), not to one project's own sandbox — it must not reuse Vibecoding's
 * per-sandbox chat transport, which talks to exactly one project's daemon. Until a fleet-level
 * assistant surface exists, an honest empty state is the entire feature. Mirrors the Diff tab's
 * pattern in `apps/vibecoding/src/components/Workbench.tsx` (name precisely what is missing and why,
 * rather than rendering a plausible-looking but non-functional composer — the Document tab's own
 * anti-pattern, which this deliberately does not repeat).
 */
export interface AssistantDockProps {
  readonly open: boolean;
  readonly dockRef: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}

export function AssistantDock({ open, dockRef, onClose }: AssistantDockProps) {
  return (
    <aside
      ref={dockRef}
      className={`assistant-dock${open ? ' assistant-dock--open' : ''}`}
      hidden={!open}
      // A valid *programmatic* focus target (`App.hooks.ts` focuses it on open) without joining the
      // normal Tab order — mirrors Tovu's own `<aside tabIndex={-1}>` for the identical reason.
      tabIndex={-1}
      aria-label="Assistant"
    >
      <div className="assistant-dock__header">
        <span>Assistant</span>
        <button type="button" className="icon-btn" title="Close assistant" aria-label="Close assistant" onClick={onClose}>
          <Close size={14} />
        </button>
      </div>
      <div className="assistant-dock__empty">
        <h4>No assistant yet</h4>
        <p>
          This will let you ask about your projects, or manage them, from anywhere in the supervisor
          — not scoped to one project&rsquo;s own sandbox, which is what a project&rsquo;s embedded
          Vibecoding view already talks to. There is no fleet-level assistant backend yet, so this panel
          stays empty rather than showing a composer that cannot actually send anything.
        </p>
      </div>
    </aside>
  );
}
