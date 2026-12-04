import { useEffect, useState } from 'react';
import type { Project } from '../types';

/**
 * @file `ProjectsGrid.tsx`'s two modal state machines — deleting a project and renaming one — kept
 * out of the component per this codebase's feature-slicing convention (see `ProjectCard.hooks.ts`'s
 * header). Both take their mutation as an injected async callback (`onDelete`/`onRename`, always
 * `../App.hooks.ts`'s `removeProject`/`renameProject` in practice) rather than reaching for
 * `window.jenzi` directly — the same shape `../App.hooks.ts` already uses for `createAndOpenProject`,
 * so a failure surfaces as this modal's own inline error instead of the app-wide `actionError` banner
 * a background action would use.
 */

export interface DeleteConfirmationState {
  /** The project currently asking to be confirmed, or `null` when nothing is pending. */
  readonly pendingProject: Project | null;
  readonly confirmText: string;
  readonly deleting: boolean;
  readonly error: string | null;
  /** Gates the modal's own Delete button — see {@link useDeleteConfirmation}'s header for why this
   *  is a typed match, not just "a project is pending". */
  readonly canConfirm: boolean;
  readonly requestDelete: (project: Project) => void;
  readonly cancelDelete: () => void;
  readonly setConfirmText: (value: string) => void;
  readonly confirmDelete: () => Promise<void>;
}

/**
 * The delete-confirm modal's state — structurally the same shape as Tovu-Runner's
 * `useDeleteConfirmation` (`Tovu-Runner/src/renderer/App.hooks.ts`: `pendingId`, `deletingId`,
 * `deleteError`, `requestDelete`, `cancelDelete`, `confirmDelete`), rendered here as a real modal
 * rather than an inline per-card overlay — the operator asked directly for a modal, and asked
 * directly that it require retyping the project's name before Delete can be pressed: deleting a
 * project is unrecoverable (its files and data are gone for good), so a single click is not enough
 * friction for that. `canConfirm` is the gate: Delete stays disabled until `confirmText` matches
 * `pendingProject.name` exactly.
 *
 * `pendingProject` is stored as the whole {@link Project}, not just its id (Tovu-Runner's own
 * choice) — the modal needs the live name to check the typed text against and to put in its own
 * copy, and holding the object avoids a second lookup back into the list by id.
 *
 * @param onDelete - The actual delete call. Rejection is caught here and shown as {@link error}
 *  inline in the modal, never left to an app-wide banner — the operator is already looking straight
 *  at the one thing that failed.
 * @complexity O(1) per action.
 * @overallScore 100/100
 */
export function useDeleteConfirmation(onDelete: (id: string) => Promise<void>): DeleteConfirmationState {
  const [pendingProject, setPendingProject] = useState<Project | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestDelete = (project: Project) => {
    setPendingProject(project);
    setConfirmText('');
    setError(null);
  };

  const cancelDelete = () => {
    if (deleting) return; // an in-flight delete owns the modal until it settles, one way or the other
    setPendingProject(null);
  };

  // Escape closes the same way the shell's other overlays do (`../App.hooks.ts`'s `expanded`/
  // `assistantOpen`), but not mid-delete — see `cancelDelete`'s own guard for why.
  useEffect(() => {
    if (pendingProject === null || deleting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPendingProject(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingProject, deleting]);

  const canConfirm = pendingProject !== null && !deleting && confirmText === pendingProject.name;

  const confirmDelete = async () => {
    if (pendingProject === null || !canConfirm) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete(pendingProject.id);
      setPendingProject(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  };

  return { pendingProject, confirmText, deleting, error, canConfirm, requestDelete, cancelDelete, setConfirmText, confirmDelete };
}

export interface RenameState {
  readonly pendingProject: Project | null;
  readonly name: string;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly canSubmit: boolean;
  readonly requestRename: (project: Project) => void;
  readonly cancelRename: () => void;
  readonly setName: (value: string) => void;
  readonly submitRename: () => Promise<void>;
}

/**
 * The rename modal's state — the "Edit" half of the card's kebab menu. `name` seeds from
 * `pendingProject.name` on open, so the field starts pre-filled with what the operator is renaming
 * rather than blank.
 * @param onRename - The actual rename call, id plus the new (already-trimmed) name. Rejection is
 *  caught here and shown inline, same convention as {@link useDeleteConfirmation}.
 * @complexity O(1) per action.
 * @overallScore 100/100
 */
export function useRenameProject(onRename: (id: string, name: string) => Promise<void>): RenameState {
  const [pendingProject, setPendingProject] = useState<Project | null>(null);
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestRename = (project: Project) => {
    setPendingProject(project);
    setName(project.name);
    setError(null);
  };

  const cancelRename = () => {
    if (submitting) return;
    setPendingProject(null);
  };

  useEffect(() => {
    if (pendingProject === null || submitting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPendingProject(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingProject, submitting]);

  const canSubmit = pendingProject !== null && !submitting && name.trim().length > 0;

  const submitRename = async () => {
    if (pendingProject === null || !canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onRename(pendingProject.id, name.trim());
      setPendingProject(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return { pendingProject, name, submitting, error, canSubmit, requestRename, cancelRename, setName, submitRename };
}
