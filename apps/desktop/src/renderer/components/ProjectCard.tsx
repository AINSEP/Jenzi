import { StatusDot } from './StatusDot';
import { usePendingElapsed } from './ProjectCard.hooks';
import { describeStatus, describeStatusDetail } from '../data/statusCopy';
import { formatRelativeTime } from '../data/relativeTime';
import type { Project } from '../types';

/**
 * One project tile in the "All" grid.
 *
 * The meta line the design called for ("SQLite · Zana 1.0.0") described the *format* of a muted
 * fact line, not a literal string to hardcode: the {@link Project} contract carries no database- or
 * stack-version field, and nothing available here can confirm every generated project is
 * SQLite-backed (the daemon's own event log is, per `apps/server/src/sandbox/local-provider.ts`,
 * but that says nothing about a generated project's own data layer, and "generated apps wire to
 * Jini adapters" leaves room for more than one). Showing that string anyway would be exactly the
 * "mock that looks real" this build was told is the worst outcome. What IS real and available: this
 * app's own version (`__ZANA_APP_VERSION__`, injected by `../vite.config.ts` from this package's
 * own `package.json`) and the project's real `createdAt` — so the meta line reports those instead.
 *
 * Rendered as a `<div role="button">`, not a `<button>`: it needs a real nested `<button>` for the
 * status dot's start/stop control, and a button cannot contain another interactive element.
 */
export interface ProjectCardProps {
  readonly project: Project;
  /** Optimistic "just clicked start" flag from `../App.hooks.ts`, ORed with the project's own
   *  `status === 'starting'` below — see that hook's doc for why both exist. */
  readonly starting: boolean;
  readonly busy: boolean;
  readonly onActivate: () => void;
  readonly onToggleRunning: () => void;
}

export function ProjectCard({ project, starting, busy, onActivate, onToggleRunning }: ProjectCardProps) {
  const isStarting = starting || project.status === 'starting';
  const elapsed = usePendingElapsed(isStarting);
  const detail = describeStatusDetail(project.statusDetail);

  return (
    <div
      role="button"
      tabIndex={0}
      className="project-card"
      onClick={onActivate}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onActivate(); }
      }}
    >
      <div className="project-card__port">{project.port}</div>
      <div className="project-card__body">
        <div className="project-card__name">{project.name}</div>
        <div className="project-card__status">
          <StatusDot
            status={project.status}
            onClick={onToggleRunning}
            disabled={busy || project.status === 'starting'}
            title={project.status === 'running' ? 'Click to stop' : 'Click to start'}
          />
          <span>{isStarting ? `Starting… ${elapsed}s` : describeStatus(project.status)}</span>
        </div>
        {project.status === 'failed' && detail && <div className="project-card__detail">{detail}</div>}
        <div className="project-card__meta">
          Created {formatRelativeTime(project.createdAt)} · Zana v{__ZANA_APP_VERSION__}
        </div>
      </div>
    </div>
  );
}
