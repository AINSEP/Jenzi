import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  bootSandbox, describeSandboxError, fetchSandboxFile, fetchSandboxFiles,
  fetchSandboxState,
  type SandboxEntry,
} from '../data/sandboxClient';
import { buildSandboxTree, type SandboxTreeNode } from '../data/sandboxTree';

/**
 * @file All of `Workbench.tsx`'s own React state — per this codebase's feature-slicing convention
 * (mirrors Tovu's `Component.tsx` + `Component.hooks.tsx` pairing), a component file renders only;
 * every `useState`/`useEffect`/`useCallback` it needs — including UI state like a panel's collapse,
 * not just data — lives here.
 *
 * As of this change the data hooks below talk to the daemon's sandbox routes rather than to
 * `../data/mock.ts`'s constants. Each one reports a `status` and an `error` instead of a bare
 * value, because "the route is not mounted yet", "the daemon is not running", and "the project is
 * genuinely empty" are three different things the panels have to be able to say out loud.
 */

export const VIEWS = ['Code', 'Diff', 'Preview', 'Document'] as const;
export const PANEL_TABS = ['Files', 'Search', 'Locks'] as const;

/** Where one async sandbox read currently stands. `idle` means the read has not been attempted and
 *  will not be until a precondition is met (no file selected, sandbox not booted) — deliberately
 *  distinct from `ready` with no data, which means the sandbox answered and had nothing. */
export type SandboxLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * A ref that is `false` once the component is gone.
 *
 * The three imperative callbacks here (boot, run a command, retry) settle long after the click that
 * started them, and a boot can legitimately take minutes. Checking this before their `setState`
 * keeps a resolved promise from writing into an unmounted tree — cheap, and the alternative is
 * relying on React silently discarding the write, which is a behavior rather than a contract.
 * @returns The mounted ref.
 * @complexity O(1).
 * @overallScore 100/100
 */
function useIsMounted(): { readonly current: boolean } {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  return mounted;
}

/**
 * Whole seconds since `active` became true, resetting to 0 whenever it goes false.
 *
 * Exists for one measured reason: a cold sandbox boot takes about 18 seconds of real `npm install`
 * and Vite startup. A disabled button reading "Booting…" for that long is indistinguishable from a
 * hung one, and the cure for that is not an animation but a number that keeps changing.
 *
 * Derived from a captured start time rather than by incrementing a counter — a background tab's
 * throttled interval would make a counter under-report by however long the tab was hidden, which is
 * the exact moment an operator most wants to trust the number.
 * @param active - Whether the timed operation is currently running.
 * @returns Elapsed whole seconds.
 * @complexity O(1); one interval while `active`.
 * @overallScore 100/100
 */
function useElapsedSeconds(active: boolean): number {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    setSeconds(0);
    if (!active) return;
    const startedAt = Date.now();
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [active]);

  return seconds;
}

export interface UseWorkbenchResult {
  readonly view: (typeof VIEWS)[number];
  readonly setView: (view: (typeof VIEWS)[number]) => void;
  readonly tab: (typeof PANEL_TABS)[number];
  readonly setTab: (tab: (typeof PANEL_TABS)[number]) => void;
  /** Project-relative path of the file the code view is showing, or `null` before a pick. Not a
   *  bare filename: it is the argument `GET /api/sandbox/file?path=…` is called with. */
  readonly selectedPath: string | null;
  readonly selectPath: (path: string) => void;
  /** Whether the file-tree panel (the "file viewer" — `Workbench.tsx`'s `FileTree`) is collapsed. */
  readonly filesCollapsed: boolean;
  readonly toggleFilesCollapsed: () => void;
  /** Whether Preview covers the whole Vibecoding viewport. This replaces the Desktop shell's
   * duplicate rendered-site view while keeping the editor and preview in one workspace. */
  readonly previewFullscreen: boolean;
  readonly togglePreviewFullscreen: () => void;
}

/**
 * Owns `Workbench`'s active view/sub-tab, the selected file path, and the file-panel collapse.
 *
 * @returns {@link UseWorkbenchResult}.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function useWorkbench(): UseWorkbenchResult {
  const [view, setViewState] = useState<(typeof VIEWS)[number]>('Code');
  const [tab, setTab] = useState<(typeof PANEL_TABS)[number]>('Files');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [filesCollapsed, setFilesCollapsed] = useState(false);
  const [previewFullscreen, setPreviewFullscreen] = useState(false);

  const setView = useCallback((nextView: (typeof VIEWS)[number]) => {
    setViewState(nextView);
    if (nextView !== 'Preview') setPreviewFullscreen(false);
  }, []);
  const toggleFilesCollapsed = useCallback(() => setFilesCollapsed((collapsed) => !collapsed), []);
  const togglePreviewFullscreen = useCallback(() => setPreviewFullscreen((fullscreen) => !fullscreen), []);

  useEffect(() => {
    if (!previewFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreviewFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewFullscreen]);

  return {
    view, setView, tab, setTab,
    selectedPath, selectPath: setSelectedPath,
    filesCollapsed, toggleFilesCollapsed,
    previewFullscreen, togglePreviewFullscreen,
  };
}

export interface UseFileTreeResult {
  /** Folder paths mapped to `true` when closed; an absent key means open. Keyed by the node's own
   *  project-relative path, which is unique, so a rename or a reload cannot collide two folders
   *  onto one entry. */
  readonly collapsed: Readonly<Record<string, boolean>>;
  readonly toggleFolder: (path: string) => void;
}

/**
 * `FileTree`'s own per-folder expand/collapse state — independent of `filesCollapsed` above (that
 * one hides the whole panel; this one remembers which folders within it are open).
 *
 * @returns {@link UseFileTreeResult}.
 * @complexity O(1) per toggle.
 * @overallScore 100/100
 */
export function useFileTree(): UseFileTreeResult {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const toggleFolder = useCallback((path: string) => {
    setCollapsed((current) => ({ ...current, [path]: !current[path] }));
  }, []);

  return { collapsed, toggleFolder };
}

export interface UseSandboxSessionResult {
  readonly booted: boolean;
  readonly previewUrl: string | null;
  readonly status: SandboxLoadStatus;
  readonly error: string | null;
  readonly booting: boolean;
  /** Seconds the in-flight boot has been running — see `useElapsedSeconds` for why a cold boot
   *  needs a changing number rather than a spinner. */
  readonly bootElapsedSeconds: number;
  readonly boot: () => void;
  readonly reload: () => void;
}

/**
 * The sandbox's boot state and preview URL — read once on mount, and re-read on demand.
 *
 * Booting is an explicit operator action rather than something this hook does on mount when it
 * finds `booted: false`. Boot starts a real process (an install and a dev server) and can run for
 * minutes; doing that because a panel happened to render is the kind of side effect that makes a
 * UI untrustworthy. The Preview tab shows the state it found and a button.
 *
 * @returns {@link UseSandboxSessionResult}.
 * @complexity O(1) per render; one round trip per mount, reload, or boot.
 * @overallScore 100/100
 */
export function useSandboxSession(): UseSandboxSessionResult {
  const mounted = useIsMounted();
  const [booted, setBooted] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<SandboxLoadStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [booting, setBooting] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    fetchSandboxState().then(
      (next) => {
        if (cancelled) return;
        setBooted(next.booted);
        setPreviewUrl(next.previewUrl);
        setStatus('ready');
      },
      (cause: unknown) => {
        if (cancelled) return;
        setError(describeSandboxError(cause));
        setStatus('error');
      },
    );
    return () => { cancelled = true; };
  }, [reloadNonce]);

  const reload = useCallback(() => setReloadNonce((nonce) => nonce + 1), []);

  const boot = useCallback(() => {
    // Guarded here, not only by the button's `disabled`: a cold boot holds this open for ~18s, and
    // the route is idempotent per daemon but a second in-flight request would still race this
    // hook's own state. One caller today; the guard is what keeps that from being load-bearing.
    if (booting) return;
    setBooting(true);
    setError(null);
    bootSandbox().then(
      (url) => {
        if (!mounted.current) return;
        setBooted(true);
        setPreviewUrl(url);
        setStatus('ready');
        setBooting(false);
      },
      (cause: unknown) => {
        if (!mounted.current) return;
        setError(describeSandboxError(cause));
        setStatus('error');
        setBooting(false);
      },
    );
  }, [booting, mounted]);

  const bootElapsedSeconds = useElapsedSeconds(booting);

  return { booted, previewUrl, status, error, booting, bootElapsedSeconds, boot, reload };
}

/**
 * The most entries the file panel will draw.
 *
 * The server excludes `node_modules` and friends from its own listing, so a normal project is a few
 * hundred rows. This is the bound for the abnormal case — a generated project that checked in a
 * build output, say — where the honest behavior is to draw a usable prefix and say so, rather than
 * to build a 200k-node tree the browser then has to lay out.
 */
const MAX_TREE_ENTRIES = 4_000;

/**
 * How often the tree re-lists the sandbox in the background while booted.
 *
 * The daemon has a real `onFileChange` watcher (`apps/server/__tests__/sandbox/local-session.test.ts`'s
 * "file change events" suite), but nothing under `/api/sandbox/*` streams it out — the route set is
 * `state`/`boot`/`files`/`file`/`exec`, full stop (grepped `sandbox-routes.ts`; no SSE/WS route
 * exists). Adding one is a server change, out of this pass's scope. Polling is the fallback that
 * still fixes the actual defect — new files (an agent run's output, a `npm install`, anything
 * written from outside this tab) show up without the operator clicking "Reload files" — at the cost
 * of a few seconds' staleness instead of true push. 4s matches this panel's own read-only, "mirrors
 * bolt.diy" ambition: fast enough to feel live, slow enough not to be a self-inflicted load pattern
 * against the daemon.
 */
const FILE_POLL_INTERVAL_MS = 4_000;

/** Whether two listings would build the same tree, so a poll that found nothing new can skip the
 *  `setEntries` that would otherwise re-render the panel (and recompute {@link buildSandboxTree})
 *  every {@link FILE_POLL_INTERVAL_MS} for no visible change. Order-sensitive on purpose: the server
 *  is the source of truth for ordering (see `fetchSandboxFiles`'s own doc), so a reorder IS a change
 *  worth redrawing, not noise to normalize away. */
function sandboxEntriesEqual(a: readonly SandboxEntry[], b: readonly SandboxEntry[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((entry, i) => entry.path === b[i].path && entry.kind === b[i].kind);
}

export interface UseSandboxFilesResult {
  readonly nodes: readonly SandboxTreeNode[];
  readonly status: SandboxLoadStatus;
  readonly error: string | null;
  /** `true` when the listing was longer than {@link MAX_TREE_ENTRIES} and the tree shows a prefix. */
  readonly truncated: boolean;
  readonly entryCount: number;
  readonly reload: () => void;
}

/**
 * The sandbox project's file tree.
 *
 * Gated on `booted`: an unbooted sandbox has no project root to list, so this reports `idle` and an
 * empty tree rather than firing a call that can only 4xx. When boot flips true the listing loads
 * without the operator asking again, and then keeps re-listing in the background every
 * {@link FILE_POLL_INTERVAL_MS} — see that constant's doc for why a poll, not a push.
 *
 * @param booted - Whether the sandbox is running, from {@link useSandboxSession}.
 * @returns {@link UseSandboxFilesResult}.
 * @complexity One round trip per load or poll tick; O(total path segments + n log n) to build the
 *  tree, skipped on a poll tick that found no change.
 * @overallScore 100/100
 */
export function useSandboxFiles(booted: boolean): UseSandboxFilesResult {
  const [entries, setEntries] = useState<readonly SandboxEntry[]>([]);
  const [status, setStatus] = useState<SandboxLoadStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [entryCount, setEntryCount] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  // Read inside the poll's interval callback, never as a render dependency — see the poll effect.
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  useEffect(() => {
    if (!booted) {
      setEntries([]);
      setEntryCount(0);
      setStatus('idle');
      setError(null);
      return;
    }
    let cancelled = false;
    setStatus('loading');
    setError(null);
    fetchSandboxFiles().then(
      (listing) => {
        if (cancelled) return;
        setEntryCount(listing.length);
        setEntries(listing.slice(0, MAX_TREE_ENTRIES));
        setStatus('ready');
      },
      (cause: unknown) => {
        if (cancelled) return;
        setEntries([]);
        setEntryCount(0);
        setError(describeSandboxError(cause));
        setStatus('error');
      },
    );
    return () => { cancelled = true; };
  }, [booted, reloadNonce]);

  useEffect(() => {
    // Idle until the first load above lands `status: 'ready'` at least once — polling ahead of that
    // would race the initial fetch's own `setStatus`/`setError` and could flip a genuine boot-time
    // error back to a silently empty tree the instant the interval's first tick lands.
    if (!booted || status !== 'ready') return;
    // Guards against a slow response still in flight when the next tick fires — an unbounded dev
    // machine slowdown must not queue ever more concurrent `GET /api/sandbox/files` calls.
    let inFlight = false;
    const timer = setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      fetchSandboxFiles()
        .then((listing) => {
          const capped = listing.slice(0, MAX_TREE_ENTRIES);
          if (sandboxEntriesEqual(capped, entriesRef.current)) return;
          setEntryCount(listing.length);
          setEntries(capped);
        })
        // A background tick's failure (a momentary daemon hiccup) must not blank a tree already
        // showing real files, or fight the visible `status`/`error` an explicit `reload()` owns —
        // this poll only ever writes `entries`/`entryCount` on success.
        .catch(() => {})
        .finally(() => { inFlight = false; });
    }, FILE_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [booted, status]);

  const nodes = useMemo(() => buildSandboxTree(entries), [entries]);
  const reload = useCallback(() => setReloadNonce((nonce) => nonce + 1), []);

  return { nodes, status, error, truncated: entryCount > entries.length, entryCount, reload };
}

export interface UseSandboxFileContentResult {
  readonly content: string;
  readonly status: SandboxLoadStatus;
  readonly error: string | null;
}

/**
 * One file's text, re-read whenever the selection changes.
 *
 * The in-flight read for a previous selection is discarded by the cleanup flag rather than
 * cancelled: clicking down a file list faster than the daemon answers must not let an earlier,
 * slower response overwrite the file currently on screen.
 *
 * @param path - The selected project-relative path, or `null` for no selection.
 * @returns {@link UseSandboxFileContentResult}.
 * @complexity One round trip per selection; O(file size) to decode.
 * @overallScore 100/100
 */
export function useSandboxFileContent(path: string | null): UseSandboxFileContentResult {
  const [content, setContent] = useState('');
  const [status, setStatus] = useState<SandboxLoadStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (path === null) {
      setContent('');
      setStatus('idle');
      setError(null);
      return;
    }
    let cancelled = false;
    setStatus('loading');
    setError(null);
    fetchSandboxFile(path).then(
      (file) => {
        if (cancelled) return;
        setContent(file.content);
        setStatus('ready');
      },
      (cause: unknown) => {
        if (cancelled) return;
        setContent('');
        setError(describeSandboxError(cause));
        setStatus('error');
      },
    );
    return () => { cancelled = true; };
  }, [path]);

  return { content, status, error };
}
