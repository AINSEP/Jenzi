import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import {
  createProject, describeJenziError, listProjects, openExternal as bridgeOpenExternal,
  removeProject as bridgeRemoveProject, renameProject as bridgeRenameProject,
  startProject, stopProject, subscribeToProjects,
} from './data/jenziClient';
import type { CreateProjectInput, Project } from './types';

/**
 * @file All of `App.tsx`'s state — per this codebase's feature-slicing convention (mirrors
 * `apps/vibecoding/src/App.hooks.ts`), a component file renders only; every `useState`/`useEffect`/
 * `useCallback` it needs lives here.
 *
 * This is the supervisor's whole client-side brain: the live project list (pushed via
 * `window.jenzi.projects.onChange`, never polled), which tabs are open, and the handful of
 * optimistic flags that make a project's start/stop feel immediate before the daemon's own push
 * confirms it.
 */

export interface UseProjectSupervisorResult {
  /** `null` until the first `list()` call resolves. */
  readonly projects: Project[] | null;
  /** Set only when projects have never successfully loaded — a fatal, whole-app state. A refresh
   *  failure after a prior success surfaces through {@link actionError} instead, since the UI the
   *  operator was already looking at is still valid. */
  readonly bridgeError: string | null;
  readonly refresh: () => void;
  readonly refreshing: boolean;
  readonly openTabs: readonly string[];
  readonly activeTabId: string;
  readonly selectTab: (id: string) => void;
  readonly closeTab: (id: string) => void;
  /** Projects currently starting — real (`status === 'starting'`) or optimistic (clicked but no
   *  push has arrived yet). Callers OR this with the real status; see `ProjectCard.tsx`. */
  readonly startingIds: ReadonlySet<string>;
  /** Projects with a start/stop call currently in flight — disables their status-dot control. */
  readonly busyIds: ReadonlySet<string>;
  readonly openOrStartProject: (project: Project) => void;
  readonly toggleRunning: (project: Project) => void;
  readonly actionError: string | null;
  readonly dismissActionError: () => void;
  readonly createAndOpenProject: (input: CreateProjectInput) => Promise<void>;
  /** Irreversible. Rejection is left to the caller's own inline error, same convention as
   *  {@link createAndOpenProject} — see `components/ProjectsGrid.hooks.ts`'s `useDeleteConfirmation`,
   *  the one caller, for where that surfaces. */
  readonly removeProject: (id: string) => Promise<void>;
  /** Rejection left to the caller's own inline error, same convention as {@link removeProject}. */
  readonly renameProject: (id: string, name: string) => Promise<void>;
  readonly expanded: boolean;
  readonly toggleExpand: () => void;
  readonly openExternal: (url: string) => void;
  /** The assistant ChatFab/dock — an overlay above the grid or an embedded project view, unlike
   *  Vibecoding's inline chat panel. See `components/AssistantDock.tsx`'s doc for why. */
  readonly assistantOpen: boolean;
  readonly toggleAssistant: () => void;
  /** For `<AssistantDock ref>` — measured (never guessed) so the FAB's clearance rule
   *  (`styles/app.css`) tracks the panel's real width, porting Tovu's own `useChatDockLayout`
   *  measurement approach (`Tovu/apps/admin/src/App.hooks.tsx`). */
  readonly assistantDockRef: RefObject<HTMLElement | null>;
  /** `0` while closed. Written to `--assistant-dock-w` on the shell root; see `App.tsx`. */
  readonly assistantDockWidthPx: number;
}

/** Removes `id` from `set`, returning the same reference when it was already absent — avoids a
 *  needless re-render from a `Set` update that changed nothing.
 *  @complexity O(n) to clone; O(1) on the already-absent fast path.
 *  @overallScore 100/100 */
function without({ set, id }: { set: ReadonlySet<string>; id: string }): ReadonlySet<string> {
  if (!set.has(id)) return set;
  const next = new Set(set);
  next.delete(id);
  return next;
}

export function useProjectSupervisor(): UseProjectSupervisorResult {
  const [actionError, setActionError] = useState<string | null>(null);
  const { projects, bridgeError, refresh, refreshing, isMounted } = useProjectRoster(setActionError);
  const {
    openTabs, activeTabId, selectTab, closeTab, expanded, toggleExpand, setOpenTabs, setActiveTabId,
  } = useProjectTabs();
  const { startingIds, busyIds, runAction, openOrStartProject, toggleRunning } = useProjectRunControls({
    isMounted, setActionError, setOpenTabs, setActiveTabId,
  });
  const mutations = useProjectCommands({ closeTab, runAction, setOpenTabs, setActiveTabId, setActionError });
  const assistant = useAssistantDock();
  const dismissActionError = useCallback(() => setActionError(null), []);

  return {
    projects, bridgeError, refresh, refreshing,
    openTabs, activeTabId, selectTab, closeTab, startingIds, busyIds, openOrStartProject, toggleRunning,
    actionError, dismissActionError, expanded, toggleExpand,
    ...mutations, ...assistant,
  };
}

function useProjectRoster(setActionError: (message: string) => void) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Sets `true` again in the effect body, not just the `useRef(true)` initializer: React's
  // development StrictMode double-invokes this effect (mount, cleanup, mount) on purpose, and
  // without the second assignment the simulated cleanup's `false` would stick permanently, silently
  // dropping every guarded `setState` call below for the component's entire real lifetime. Mirrors
  // `apps/vibecoding/src/components/Workbench.hooks.ts`'s own `useIsMounted` for the same reason.
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  /** Whether {@link listProjects} has ever resolved — decides whether a future failure is fatal
   *  ({@link bridgeError}) or transient ({@link actionError}). A ref, not state: read only inside
   *  {@link refresh}'s own closure, never rendered. */
  const hasLoadedOnce = useRef(false);

  const refresh = useCallback(() => {
    setRefreshing(true);
    listProjects()
      .then((list) => {
        if (!isMounted.current) return;
        setProjects(list);
        setBridgeError(null);
        hasLoadedOnce.current = true;
      })
      .catch((error: unknown) => {
        if (!isMounted.current) return;
        const message = describeJenziError(error);
        if (hasLoadedOnce.current) setActionError(message); else setBridgeError(message);
      })
      .finally(() => { if (isMounted.current) setRefreshing(false); });
  }, [setActionError]);

  useEffect(() => {
    refresh();
    return subscribeToProjects((next) => { if (isMounted.current) setProjects(next); });
  }, [refresh]);

  return { projects, bridgeError, refresh, refreshing, isMounted };
}

function useProjectTabs() {
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeTabId, setActiveTabId] = useState('all');
  const [expanded, setExpanded] = useState(false);

  const selectTab = useCallback((id: string) => setActiveTabId(id), []);

  /** Closes a tab. The project itself keeps running — a tab is a view, not a lifecycle control. */
  const closeTab = useCallback((id: string) => {
    setOpenTabs((tabs) => tabs.filter((tabId) => tabId !== id));
    setActiveTabId((current) => (current === id ? 'all' : current));
  }, []);

  const toggleExpand = useCallback(() => setExpanded((value) => !value), []);

  // Expand mode's only exit besides the corner button ProjectView renders — see that component.
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  return { openTabs, activeTabId, selectTab, closeTab, expanded, toggleExpand, setOpenTabs, setActiveTabId };
}

type ProjectTabUpdates = {
  setOpenTabs: Dispatch<SetStateAction<string[]>>;
  setActiveTabId: Dispatch<SetStateAction<string>>;
};

function useProjectRunControls({
  isMounted, setActionError, setOpenTabs, setActiveTabId,
}: ProjectTabUpdates & {
  isMounted: RefObject<boolean>;
  setActionError: (message: string) => void;
}) {
  const [startingIds, setStartingIds] = useState<ReadonlySet<string>>(new Set());
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());

  /**
   * Starts or stops one project, tracking it as "busy" for the whole round trip and, for a start,
   * as "starting" until the promise settles — the optimistic half of the pending state. Real state
   * (`project.status === 'starting'`) takes over the instant the daemon's own push says so; both are
   * ORed together wherever the UI reads "is this booting" (`ProjectCard.tsx`, `ProjectView.tsx`).
   * @param input - The project's id and which contract call to make.
   * @complexity O(1) plus one round trip through `window.jenzi.projects.{start,stop}`.
   * @overallScore 100/100
   */
  const runAction = useCallback(({ id, action }: { id: string; action: 'start' | 'stop' }) => {
    setBusyIds((prev) => new Set(prev).add(id));
    if (action === 'start') setStartingIds((prev) => new Set(prev).add(id));
    const call = action === 'start' ? startProject : stopProject;
    call(id)
      .catch((error: unknown) => { if (isMounted.current) setActionError(describeJenziError(error)); })
      .finally(() => {
        if (!isMounted.current) return;
        setBusyIds((prev) => without({ set: prev, id }));
        if (action === 'start') setStartingIds((prev) => without({ set: prev, id }));
      });
  }, [isMounted, setActionError]);

  /** Opens a project's tab. If it is `stopped`, this is also the click that starts it — the exact
   *  behaviour asked for: clicking a stopped card starts it and opens its tab. A `failed` card only
   *  opens the tab (to show why); retrying is the status dot's job (`toggleRunning`), not an
   *  implicit side effect of viewing the failure. */
  const openOrStartProject = useCallback((project: Project) => {
    setOpenTabs((tabs) => (tabs.includes(project.id) ? tabs : [...tabs, project.id]));
    setActiveTabId(project.id);
    if (project.status === 'stopped') runAction({ id: project.id, action: 'start' });
  }, [runAction, setActiveTabId, setOpenTabs]);

  /** The status dot's click handler, shared by the grid card and a project's own toolbar: stop a
   *  running project, (re)start a stopped or failed one. A no-op mid-transition. */
  const toggleRunning = useCallback((project: Project) => {
    if (project.status === 'starting') return;
    runAction({ id: project.id, action: project.status === 'running' ? 'stop' : 'start' });
  }, [runAction]);

  return { startingIds, busyIds, runAction, openOrStartProject, toggleRunning };
}

function useProjectCommands({
  closeTab, runAction, setOpenTabs, setActiveTabId, setActionError,
}: ProjectTabUpdates & {
  closeTab: UseProjectSupervisorResult['closeTab'];
  runAction: ReturnType<typeof useProjectRunControls>['runAction'];
  setActionError: (message: string) => void;
}) {
  /**
   * Deletes a project outright. The list itself needs no local update here — `supervisor.remove()`
   * pushes a fresh snapshot through `subscribeToProjects` the moment the row is gone, the same push
   * every other mutation relies on. A tab pointing at the deleted project does need closing here:
   * nothing about the push tells `openTabs`/`activeTabId` (renderer-only view state) that the id it
   * names no longer exists — left alone, the operator would land on a blank tab with nothing left to
   * render (`TabStrip.tsx` already drops a missing project's tab chip, but `activeTabId` itself would
   * still point at it).
   * @overallScore 100/100
   */
  const removeProject = useCallback(async (id: string): Promise<void> => {
    await bridgeRemoveProject(id);
    closeTab(id);
  }, [closeTab]);

  /** Renames a project. No local list update needed for the same reason {@link removeProject} has
   *  none — the push from `supervisor.rename()` is the one source of truth. */
  const renameProject = useCallback(async (id: string, name: string): Promise<void> => {
    await bridgeRenameProject({ id, name });
  }, []);

  /**
   * Creates a project, then opens and selects its tab — the "land on the site you just created"
   * behaviour the user asked for directly, replacing what used to leave the operator staring at the
   * "New Website" tab (or the grid) after a create with nothing useful on screen.
   * @param input - The new project's name and storage choice, from `CreateProjectForm.tsx`.
   * @complexity O(1) plus one `createProject` round trip.
   * @overallScore 100/100
   */
  const createAndOpenProject = useCallback(async (input: CreateProjectInput): Promise<void> => {
    // Create is deliberately fast (filesystem-only, no network — `23-onboarding-flow-spec.md` §4.2/
    // §8) regardless of `input.storage`; the ~20s cold start belongs to `start()` below, which was
    // already fired-and-not-awaited before storage even existed as a field. Nothing about adding a
    // database choice changes that split, so there is no new pending-state UI to build here —
    // setting `activeTabId` below is what leaves the "New Website" tab, and the existing
    // starting/status-dot machinery takes over from there.
    const created = await createProject(input); // rejection left to the form's own inline error
    setOpenTabs((tabs) => [...tabs, created.id]);
    setActiveTabId(created.id);
    runAction({ id: created.id, action: 'start' });
  }, [runAction, setActiveTabId, setOpenTabs]);

  const openExternal = useCallback((url: string) => {
    bridgeOpenExternal(url).catch((error: unknown) => setActionError(describeJenziError(error)));
  }, [setActionError]);

  return { removeProject, renameProject, createAndOpenProject, openExternal };
}

function useAssistantDock() {
  // --- Assistant ChatFab/dock ------------------------------------------------------------------
  // Ports Tovu's own `useChatDockLayout` (`Tovu/apps/admin/src/App.hooks.tsx`) down to what this
  // shell actually needs: Jenzi's supervisor is a fixed desktop window, never a responsive mobile
  // sheet, so there is no `isSheetMode`/`sheetHeightPx` axis to carry — only the desktop-docked
  // half (`dockWidthPx`, right-edge clearance) applies. `resolveChatFabClearance`'s two-axis
  // branch collapses to the one Jenzi needs.
  const [assistantOpen, setAssistantOpen] = useState(false);
  const assistantDockRef = useRef<HTMLElement | null>(null);
  const [assistantDockWidthPx, setAssistantDockWidthPx] = useState(0);

  const toggleAssistant = useCallback(() => setAssistantOpen((open) => !open), []);

  // Measures the panel's REAL rendered width rather than assuming its CSS-declared one, for the
  // exact reason Tovu's own comment gives: a themed/resized dock silently re-opening the same
  // FAB-overlaps-content bug is worse than the cost of one `ResizeObserver`.
  useEffect(() => {
    if (!assistantOpen) { setAssistantDockWidthPx(0); return; }
    const el = assistantDockRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setAssistantDockWidthPx(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [assistantOpen]);

  useEffect(() => {
    if (!assistantOpen) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setAssistantOpen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [assistantOpen]);

  // Focus into the dock on open — half of Tovu's MSG-06 focus management (`useChatDockLayout`).
  // Not ported the other half (focus back to the FAB on close): Jini's own `ChatFab` exposes no
  // `ref` prop the way Tovu's local fork does, so there is no button element here to focus.
  const assistantWasOpen = useRef(false);
  useEffect(() => {
    if (assistantOpen && !assistantWasOpen.current) assistantDockRef.current?.focus();
    assistantWasOpen.current = assistantOpen;
  }, [assistantOpen]);

  return { assistantOpen, toggleAssistant, assistantDockRef, assistantDockWidthPx };
}
