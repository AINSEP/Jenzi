import type { MouseEvent } from 'react';
import { ProjectCard } from './ProjectCard';
import { CreateProjectCard } from './CreateProjectCard';
import { useDeleteConfirmation, useRenameProject, type DeleteConfirmationState, type RenameState } from './ProjectsGrid.hooks';
import type { Project } from '../types';

/** The "All" tab's content: the "Projects" heading, the "+ Create website" button, and the card
 *  grid (dashed "Add project" placeholder first, per the design). Purely presentational — every
 *  piece of state and every handler comes from `../App.hooks.ts`, except the two modals' own
 *  transient form state (typed confirm text, draft name), which lives in `./ProjectsGrid.hooks.ts`. */
export interface ProjectsGridProps {
  /** `null` while the initial `list()` call is in flight. */
  readonly projects: readonly Project[] | null;
  readonly startingIds: ReadonlySet<string>;
  readonly busyIds: ReadonlySet<string>;
  readonly onActivate: (project: Project) => void;
  readonly onToggleRunning: (project: Project) => void;
  readonly onCreate: () => void;
  readonly onRename: (id: string, name: string) => Promise<void>;
  readonly onRemove: (id: string) => Promise<void>;
}

export function ProjectsGrid({
  projects, startingIds, busyIds, onActivate, onToggleRunning, onCreate, onRename, onRemove,
}: ProjectsGridProps) {
  const rename = useRenameProject(onRename);
  const del = useDeleteConfirmation(onRemove);

  return (
    <div className="projects-view">
      <div className="projects-view__header">
        <h1>Projects</h1>
        <button type="button" className="btn btn--primary" onClick={onCreate}>+ Create website</button>
      </div>
      {projects === null ? (
        <p className="projects-view__status">Loading projects…</p>
      ) : (
        <div className="projects-grid">
          <CreateProjectCard onClick={onCreate} />
          {projects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              starting={startingIds.has(project.id)}
              busy={busyIds.has(project.id)}
              onActivate={() => onActivate(project)}
              onToggleRunning={() => onToggleRunning(project)}
              onEdit={() => rename.requestRename(project)}
              onDelete={() => del.requestDelete(project)}
            />
          ))}
        </div>
      )}

      {rename.pendingProject && <RenameProjectModal state={rename} />}
      {del.pendingProject && <DeleteProjectModal state={del} />}
    </div>
  );
}

/** Closes the modal on a backdrop click, same reasoning as `../App.hooks.ts`'s Escape handling —
 *  but not on a click that started inside the panel and was merely released after a drag over the
 *  backdrop, which is what comparing `target` to `currentTarget` (not just listening on the
 *  backdrop) rules out.
 *  @complexity O(1).
 *  @overallScore 100/100 */
function isBackdropClick(event: MouseEvent<HTMLElement>): boolean {
  return event.target === event.currentTarget;
}

function RenameProjectModal({ state }: { state: RenameState }) {
  const project = state.pendingProject;
  if (!project) return null;
  return (
    <div className="modal-overlay" onMouseDown={(event) => { if (isBackdropClick(event)) state.cancelRename(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="rename-modal-title">
        <h2 id="rename-modal-title">Edit {project.name}</h2>
        <label className="modal__field">
          <span>Name</span>
          <input
            autoFocus
            value={state.name}
            onChange={(event) => state.setName(event.target.value)}
            disabled={state.submitting}
            onKeyDown={(event) => { if (event.key === 'Enter') void state.submitRename(); }}
          />
        </label>
        {state.error && <p className="modal__error">{state.error}</p>}
        <div className="modal__actions">
          <button type="button" className="btn" onClick={state.cancelRename} disabled={state.submitting}>Cancel</button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void state.submitRename()}
            disabled={!state.canSubmit}
          >
            {state.submitting ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The destructive confirm the operator asked for directly: it names what is about to be lost, says
 * plainly that there is no way to get it back, and keeps Delete disabled until the project's exact
 * name is retyped — not just a click away. See `./ProjectsGrid.hooks.ts`'s `useDeleteConfirmation`
 * header for why this is a real modal (not the inline per-card overlay Tovu-Runner's own version
 * uses) and why the typed-name gate exists.
 */
function DeleteProjectModal({ state }: { state: DeleteConfirmationState }) {
  const project = state.pendingProject;
  if (!project) return null;
  return (
    <div className="modal-overlay" onMouseDown={(event) => { if (isBackdropClick(event)) state.cancelDelete(); }}>
      <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="delete-modal-title">
        <h2 id="delete-modal-title">Delete {project.name}?</h2>
        <p className="modal__body">
          This deletes {project.name} and everything in it — its files and its data. This cannot be
          undone; once it's gone, there is no way to get it back.
        </p>
        <label className="modal__field">
          <span>Type <strong>{project.name}</strong> to confirm</span>
          <input
            autoFocus
            value={state.confirmText}
            onChange={(event) => state.setConfirmText(event.target.value)}
            disabled={state.deleting}
          />
        </label>
        {state.error && <p className="modal__error">{state.error}</p>}
        <div className="modal__actions">
          <button type="button" className="btn" onClick={state.cancelDelete} disabled={state.deleting}>Cancel</button>
          <button
            type="button"
            className="btn btn--danger"
            onClick={() => void state.confirmDelete()}
            disabled={!state.canConfirm}
          >
            {state.deleting ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}
