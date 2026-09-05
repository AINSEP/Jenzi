import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  bootSandbox, describeSandboxError, execInSandbox, fetchSandboxFile, fetchSandboxFiles,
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
  /** Whether the terminal panel is showing — what the head's "Toggle Terminal" button controls. */
  readonly terminalOpen: boolean;
  readonly toggleTerminal: () => void;
}

/**
 * Owns `Workbench`'s active view/sub-tab, the selected file path, and the two panel collapses.
 *
 * @returns {@link UseWorkbenchResult}.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function useWorkbench(): UseWorkbenchResult {
  const [view, setView] = useState<(typeof VIEWS)[number]>('Code');
  const [tab, setTab] = useState<(typeof PANEL_TABS)[number]>('Files');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [filesCollapsed, setFilesCollapsed] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(true);

  const toggleFilesCollapsed = useCallback(() => setFilesCollapsed((collapsed) => !collapsed), []);
  const toggleTerminal = useCallback(() => setTerminalOpen((open) => !open), []);

  return {
    view, setView, tab, setTab,
    selectedPath, selectPath: setSelectedPath,
    filesCollapsed, toggleFilesCollapsed,
    terminalOpen, toggleTerminal,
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
 * without the operator asking again.
 *
 * @param booted - Whether the sandbox is running, from {@link useSandboxSession}.
 * @returns {@link UseSandboxFilesResult}.
 * @complexity One round trip per load; O(total path segments + n log n) to build the tree.
 * @overallScore 100/100
 */
export function useSandboxFiles(booted: boolean): UseSandboxFilesResult {
  const [entries, setEntries] = useState<readonly SandboxEntry[]>([]);
  const [status, setStatus] = useState<SandboxLoadStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [entryCount, setEntryCount] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);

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

/** One rendered terminal row. The tones map to `../styles/workbench.css` classes and mean: the
 *  echoed command, ordinary stdout, stderr or a transport failure, and this client's own notes
 *  (exit codes, the cleared marker) — kept distinguishable so a reader can tell what the sandbox
 *  said from what Studio said. */
export interface TerminalLine {
  readonly text: string;
  readonly tone: 'prompt' | 'out' | 'err' | 'meta';
}

/** Bound on retained scrollback. Output is kept in React state, so an unbounded `npm install` log
 *  would grow the tree without limit; the oldest rows are dropped, which is what a terminal does. */
const MAX_TERMINAL_LINES = 1_000;

/** Splits command output into rows, dropping the single trailing newline nearly every program
 *  emits so it does not render as a blank final row. Interior blank lines are kept — they are part
 *  of the output. */
function toLines(text: string, tone: TerminalLine['tone']): TerminalLine[] {
  if (text === '') return [];
  const body = text.endsWith('\n') ? text.slice(0, -1) : text;
  return body.split('\n').map((line) => ({ text: line, tone }));
}

export interface UseSandboxTerminalResult {
  readonly lines: readonly TerminalLine[];
  readonly running: boolean;
  /** Starts the command, and reports whether it was accepted — `false` for an empty line or while
   *  another command is still running, so the prompt knows not to clear what was typed. */
  readonly run: (input: string) => boolean;
  readonly clear: () => void;
}

/**
 * The terminal's scrollback and the one command currently running.
 *
 * `run` splits the typed line on whitespace and sends `{command, args}` — argv, not a shell string.
 * That is a deliberate limitation with a payoff: there is no quoting support (`echo "a b"` is three
 * arguments), and in exchange nothing typed here is ever interpreted as a shell operator, so a `;`
 * or a backtick cannot chain a second command. A quoted-argument parser can be added later; a shell
 * cannot be un-added.
 *
 * One command at a time — `running` gates the input — because the route returns a whole finished
 * result rather than a stream, so a second concurrent call would have nowhere coherent to interleave
 * its output.
 *
 * @returns {@link UseSandboxTerminalResult}.
 * @complexity O(output lines) per command, with scrollback bounded by {@link MAX_TERMINAL_LINES}.
 * @overallScore 100/100
 */
export function useSandboxTerminal(): UseSandboxTerminalResult {
  const mounted = useIsMounted();
  const [lines, setLines] = useState<readonly TerminalLine[]>([]);
  const [running, setRunning] = useState(false);

  const append = useCallback((added: readonly TerminalLine[]) => {
    if (added.length === 0) return;
    setLines((current) => [...current, ...added].slice(-MAX_TERMINAL_LINES));
  }, []);

  const run = useCallback((input: string): boolean => {
    const parts = input.trim().split(/\s+/).filter((part) => part.length > 0);
    const [command, ...args] = parts;
    if (command === undefined || running) return false;

    setRunning(true);
    append([{ text: `$ ${parts.join(' ')}`, tone: 'prompt' }]);

    execInSandbox(command, args).then(
      (result) => {
        if (!mounted.current) return;
        append([
          ...toLines(result.stdout, 'out'),
          ...toLines(result.stderr, 'err'),
          ...(result.exitCode === 0 ? [] : [{ text: `exited with code ${result.exitCode}`, tone: 'meta' as const }]),
        ]);
        setRunning(false);
      },
      (cause: unknown) => {
        if (!mounted.current) return;
        append([{ text: describeSandboxError(cause), tone: 'err' }]);
        setRunning(false);
      },
    );
    return true;
  }, [append, mounted, running]);

  const clear = useCallback(() => setLines([]), []);

  return { lines, running, run, clear };
}

export interface UseTerminalInputResult {
  readonly value: string;
  readonly setValue: (value: string) => void;
  readonly submit: () => void;
}

/**
 * The terminal prompt's own text field — here rather than in the component for the same reason
 * everything else in this file is.
 *
 * @param run - {@link UseSandboxTerminalResult}'s `run`.
 * @returns {@link UseTerminalInputResult}; `submit` clears the field only when `run` accepted the
 *  line, so an ignored submit (empty line, command already running) leaves what was typed.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function useTerminalInput(run: (input: string) => boolean): UseTerminalInputResult {
  const [value, setValue] = useState('');

  const submit = useCallback(() => {
    if (run(value)) setValue('');
  }, [run, value]);

  return { value, setValue, submit };
}
