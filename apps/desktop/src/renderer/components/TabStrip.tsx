import { StatusDot } from './StatusDot';
import { Close } from './icons';
import type { Project } from '../types';

/**
 * The "All" tab plus one tab per opened project. Closing a tab (×) only removes the view — the
 * project it belonged to keeps running; that's the status dot's job, not this component's.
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
}

export function TabStrip({ projects, openTabs, activeTabId, onSelect, onClose }: TabStripProps) {
  const byId = new Map(projects.map((project) => [project.id, project] as const));
  return (
    <div className="tab-strip" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={activeTabId === 'all'}
        className={`tab${activeTabId === 'all' ? ' tab--active' : ''}`}
        onClick={() => onSelect('all')}
      >
        All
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
