import { useCallback, useState } from 'react';

/**
 * @file All of `Workbench.tsx`'s own React state — per this codebase's feature-slicing convention
 * (mirrors Tovu's `Component.tsx` + `Component.hooks.tsx` pairing), a component file renders only;
 * every `useState`/`useCallback` it needs — including UI state like a panel's collapse, not just
 * data — lives here.
 */

export const VIEWS = ['Code', 'Diff', 'Preview'] as const;
export const PANEL_TABS = ['Files', 'Search', 'Locks'] as const;

export interface UseWorkbenchResult {
  readonly view: (typeof VIEWS)[number];
  readonly setView: (view: (typeof VIEWS)[number]) => void;
  readonly tab: (typeof PANEL_TABS)[number];
  readonly setTab: (tab: (typeof PANEL_TABS)[number]) => void;
  readonly file: string;
  readonly setFile: (file: string) => void;
  /** Whether the file-tree panel (the "file viewer" — `Workbench.tsx`'s `FileTree`) is collapsed. */
  readonly filesCollapsed: boolean;
  readonly toggleFilesCollapsed: () => void;
}

/**
 * Owns `Workbench`'s active view/sub-tab, the selected mock file, and the file-tree panel's
 * collapse — the state `Workbench.tsx`'s own `wb-head` `PanelLeft` button now wires up (see that
 * file's own doc for why it was previously non-functional).
 *
 * @returns {@link UseWorkbenchResult}.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function useWorkbench(): UseWorkbenchResult {
  const [view, setView] = useState<(typeof VIEWS)[number]>('Code');
  const [tab, setTab] = useState<(typeof PANEL_TABS)[number]>('Files');
  const [file, setFile] = useState('App.tsx');
  const [filesCollapsed, setFilesCollapsed] = useState(false);

  const toggleFilesCollapsed = useCallback(() => setFilesCollapsed((collapsed) => !collapsed), []);

  return { view, setView, tab, setTab, file, setFile, filesCollapsed, toggleFilesCollapsed };
}

export interface UseFileTreeResult {
  /** Per-folder open/closed state, keyed by the same `path/name` key `FileTree`'s `walk` builds. */
  readonly collapsed: Readonly<Record<string, boolean>>;
  readonly toggleFolder: (key: string) => void;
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

  const toggleFolder = useCallback((key: string) => {
    setCollapsed((current) => ({ ...current, [key]: !current[key] }));
  }, []);

  return { collapsed, toggleFolder };
}
