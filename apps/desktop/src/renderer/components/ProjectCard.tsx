import { StatusDot } from './StatusDot';
import { Kebab } from './icons';
import { usePendingElapsed, useCardMenu } from './ProjectCard.hooks';
import { describeStatus, describeStatusDetail } from '../data/statusCopy';
import { formatRelativeTime } from '../data/relativeTime';
import type { Project } from '../types';

/**
 * One project tile in the "All" grid.
 *
 * The meta line the design called for ("SQLite · Jenzi 1.0.0") described the *format* of a muted
 * fact line, not a literal string to hardcode: the {@link Project} contract carries no database- or
 * stack-version field, and nothing available here can confirm every generated project is
 * SQLite-backed (the daemon's own event log is, per `apps/server/src/sandbox/local-provider.ts`,
 * but that says nothing about a generated project's own data layer, and "generated apps wire to
 * Jini adapters" leaves room for more than one). Showing that string anyway would be exactly the
 * "mock that looks real" this build was told is the worst outcome. What IS real and available: this
 * app's own version (`__JENZI_APP_VERSION__`, injected by `../vite.config.ts` from this package's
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
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}

export function ProjectCard({ project, starting, busy, onActivate, onToggleRunning, onEdit, onDelete }: ProjectCardProps) {
  const isStarting = starting || project.status === 'starting';
  const elapsed = usePendingElapsed(isStarting);
  const detail = describeStatusDetail(project.statusDetail);
  const menu = useCardMenu();
  // Shared by the status dot and the Start/Stop button below: a project mid-transition, or with an
  // action already in flight for it, takes neither control — so a double click can't fire two starts.
  const actionDisabled = busy || project.status === 'starting';
  const actionLabel = project.status === 'running' ? 'Stop' : project.status === 'failed' ? 'Retry' : 'Start';
  // Stop deliberately keeps the plain `.btn` treatment rather than `.btn--primary`'s orange: the
  // accent is spent elsewhere on "here's something to start" (a stopped/failed card, the grid
  // header's own `+ Create website`), and a grid where every RUNNING card also carries a loud accent
  // button would drown that signal in orange precisely when there is nothing to prompt.
  const actionClassName = project.status === 'running' ? 'btn' : 'btn btn--primary';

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
        <div className="project-card__title">
          <div className="project-card__name">{project.name}</div>
          <ProjectCardMenu name={project.name} menu={menu} onEdit={onEdit} onDelete={onDelete} />
        </div>
        <ProjectCardStatus
          status={project.status}
          pendingLabel={isStarting ? `Starting… ${elapsed}s` : null}
          onToggleRunning={onToggleRunning}
          disabled={actionDisabled}
        />
        {project.status === 'failed' && detail && <div className="project-card__detail">{detail}</div>}
        {/* Same stopPropagation guard as the kebab menu above, and for the same reason: this button
            sits inside the card's own click/Enter/Space target. Mirrors `ProjectView.tsx`'s own
            Start/Retry control (same label rule, same `onToggleRunning`/`busy`) rather than a second,
            subtly different state machine for the same action. */}
        <button
          type="button"
          className={`project-card__action ${actionClassName}`}
          onClick={(event) => { event.stopPropagation(); onToggleRunning(); }}
          onKeyDown={(event) => event.stopPropagation()}
          disabled={actionDisabled}
        >
          {actionLabel}
        </button>
        <div className="project-card__meta">
          Created {formatRelativeTime({ iso: project.createdAt })} · Jenzi v{__JENZI_APP_VERSION__}
        </div>
      </div>
    </div>
  );
}

/**
 * stopPropagation on both events, not just click: the card above also activates on an
 * Enter/Space keydown, and a menu item is a real <button> a keyboard user can reach and
 * "press" the same way — without this, choosing Edit or Delete by keyboard would also
 * open the project underneath the menu. Mirrors Tovu-Runner's identical `CardConfirmOverlay`
 * guard (`Tovu-Runner/src/renderer/ProjectGrid.tsx`).
 */
function ProjectCardMenu({
  name, menu, onEdit, onDelete,
}: Pick<ProjectCardProps, 'onEdit' | 'onDelete'> & { name: string; menu: ReturnType<typeof useCardMenu> }) {
  return (
    <div
      className="project-card__menu"
      role="group"
      ref={menu.containerRef}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="project-card__menu-trigger"
        aria-label={`${name} options`}
        aria-haspopup="true"
        aria-expanded={menu.open}
        onClick={() => menu.setOpen((current) => !current)}
      >
        <Kebab size={14} />
      </button>
      {menu.open && (
        <div className="project-card__menu-dropdown" role="menu">
          <button
            type="button"
            role="menuitem"
            className="project-card__menu-item"
            onClick={() => { menu.setOpen(false); onEdit(); }}
          >
            Edit
          </button>
          <button
            type="button"
            role="menuitem"
            className="project-card__menu-item project-card__menu-item--danger"
            onClick={() => { menu.setOpen(false); onDelete(); }}
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

function ProjectCardStatus({
  status, pendingLabel, onToggleRunning, disabled,
}: Pick<ProjectCardProps, 'onToggleRunning'> & {
  status: Project['status'];
  pendingLabel: string | null;
  disabled: boolean;
}) {
  return (
    <div className="project-card__status">
      <StatusDot
        status={status}
        onClick={onToggleRunning}
        disabled={disabled}
        title={status === 'running' ? 'Click to stop' : 'Click to start'}
      />
      <span>{pendingLabel ?? describeStatus(status)}</span>
    </div>
  );
}
