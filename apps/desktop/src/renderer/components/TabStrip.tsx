import { StatusDot } from './StatusDot';
import { Close } from './icons';
import type { Project } from '../types';

/**
 * The "All" and "New Website" tabs, always present in that order, plus one tab per opened
 * project in the order it was opened. Closing a tab (×) only removes the view — the project it
 * belonged to keeps running; that's the status dot's job, not this component's.
 *
 * Each project tab is a `<div role="tab">` rather than a `<button>`: it needs a real nested
 * `<button>` for the close control, and a button cannot contain another interactive element.
 */
export interface TabStripProps {
  readonly projects: readonly Project[];
  readonly openTabs: readonly string[];
  readonly activeTabId: string;
  readonly onSelect: (id: string) => void;
  readonly onClose: (id: string) => void;
  /** "New Website"'s click handler — the same `openCreateDialog` the grid header's "+ Create
   *  website" button and the dashed "Add project" card already call (`CreateProjectDialog.tsx`),
   *  so there is one create entry point behind three affordances, not three. */
  readonly onCreate: () => void;
}

export function TabStrip({ projects, openTabs, activeTabId, onSelect, onClose, onCreate }: TabStripProps) {
  const byId = new Map(projects.map((project) => [project.id, project] as const));
  return (
    <div className="tab-strip" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={activeTabId === 'all'}
        className={`tab tab--fleet${activeTabId === 'all' ? ' tab--active' : ''}`}
        onClick={() => onSelect('all')}
      >
        All
      </button>
      {/* Not `role="tab"`/`aria-selected`: it never becomes the strip's selected tab, it only pops
          the create dialog as an overlay over whatever tab is already showing — so it is styled
          like a tab (same trapezoid, same strip) but behaves like the button it actually is. */}
      <button type="button" className="tab tab--fleet" onClick={onCreate}>
        + New Website
      </button>
      {openTabs.map((id) => {
        const project = byId.get(id);
        // Removed from the list mid-session (e.g. deleted elsewhere) — the tab quietly stops
        // rendering rather than showing stale data for a project that no longer exists.
        if (!project) return null;
        return (
          <div
            key={id}
            role="tab"
            tabIndex={0}
            aria-selected={activeTabId === id}
            className={`tab${activeTabId === id ? ' tab--active' : ''}`}
            onClick={() => onSelect(id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(id); }
            }}
          >
            <StatusDot status={project.status} />
            <span className="tab__name">{project.name}</span>
            <button
              type="button"
              className="tab__close"
              aria-label={`Close ${project.name}`}
              onClick={(event) => { event.stopPropagation(); onClose(id); }}
            >
              <Close size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
