import { useElapsedSeconds } from '../hooks/useElapsedSeconds';
import { useDismissibleDropdown } from '../hooks/useDismissibleDropdown';

/**
 * @file `ProjectCard.tsx`'s local hook needs: how many seconds its project has been (optimistically
 * or really) starting, plus its kebab menu's open/dismiss state. Both are thin wrappers over shared
 * hooks (`../hooks/useElapsedSeconds.ts`, `../hooks/useDismissibleDropdown.ts`) — this file exists
 * only so `ProjectCard.tsx` stays a pure render, per this codebase's feature-slicing convention (see
 * `apps/vibecoding/src/components/Workbench.hooks.ts`'s header).
 */
export function usePendingElapsed(isStarting: boolean): number {
  return useElapsedSeconds(isStarting);
}

/** The card's kebab menu (Edit, Delete): open state and outside-click dismiss. */
export function useCardMenu(): ReturnType<typeof useDismissibleDropdown<HTMLDivElement>> {
  return useDismissibleDropdown<HTMLDivElement>();
}
