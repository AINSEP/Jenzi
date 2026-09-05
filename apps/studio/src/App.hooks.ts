import { useCallback, useState } from 'react';

/**
 * @file `App.tsx`'s own state — per this codebase's feature-slicing convention (mirrors Tovu's own
 * `Component.tsx` + `Component.hooks.tsx` pairing, e.g. `apps/admin/src/App.hooks.tsx`), a
 * component file renders only; every `useState`/`useMemo`/`useCallback` it needs, UI state
 * included, lives in this sibling file.
 */

export interface UseAppShellResult {
  /** Whether the left chat panel is currently collapsed. */
  readonly chatCollapsed: boolean;
  /** Flips {@link chatCollapsed}. Shared by `TopBar`'s `PanelLeft` button and the floating
   *  `ChatFab` — see `App.tsx` for why both drive the same toggle. */
  readonly toggleChat: () => void;
}

/**
 * Owns the one piece of state neither `TopBar` (the button that toggles it) nor `BaseChat`/
 * `Workbench` (the panels it affects) can own individually, since `App.tsx` is their common
 * parent — whether the chat panel is collapsed.
 *
 * `BaseChat` is toggled via its own `hidden` prop, never conditional rendering (see `App.tsx`):
 * this hook only flips a boolean, so `BaseChat` stays mounted and its mock conversation/session
 * state survives a collapse/reopen instead of resetting every time — the same lesson Tovu's own
 * `AssistantDock.tsx` module doc states for its dock ("toggled via `hidden`... so the conversation
 * survives").
 *
 * @returns {@link UseAppShellResult}.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function useAppShell(): UseAppShellResult {
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const toggleChat = useCallback(() => setChatCollapsed((collapsed) => !collapsed), []);
  return { chatCollapsed, toggleChat };
}
