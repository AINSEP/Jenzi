import { useElapsedSeconds } from '../hooks/useElapsedSeconds';

/**
 * @file `ProjectCard.tsx`'s only local hook need: how many seconds its project has been (optimistically
 * or really) starting. Thin on purpose — the counting logic itself is `../hooks/useElapsedSeconds.ts`,
 * shared with `ProjectView.hooks.ts`. This file exists only so `ProjectCard.tsx` stays a pure render,
 * per this codebase's feature-slicing convention (see `apps/studio/src/components/Workbench.hooks.ts`'s
 * header).
 */
export function usePendingElapsed(isStarting: boolean): number {
  return useElapsedSeconds(isStarting);
}
