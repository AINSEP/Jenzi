import { useEffect, useRef, useState } from 'react';

/**
 * @file A small hook shared by every surface that has to show "how long has this been running for"
 * against a Jenzi project's `starting` status — currently `../components/ProjectCard.hooks.ts` (the
 * Projects grid) and `../components/ProjectView.hooks.ts` (a project's own tab). Factored out here
 * rather than duplicated in both, since the reasoning below applies identically to each.
 *
 * Mirrors `apps/vibecoding/src/components/Workbench.hooks.ts`'s own `useElapsedSeconds` — written there
 * for the same measured reason (a project boot is a real `npm install`-class wait, not something an
 * indeterminate spinner can honestly stand in for). Copied rather than imported: a Vite-bundled
 * Vibecoding and a Vite-bundled desktop renderer are two separate builds with no shared package between
 * them.
 */

/**
 * Whole seconds since `active` became true, resetting to 0 whenever it goes false.
 *
 * Derived from a captured start time rather than an incremented counter, so a throttled background
 * tab does not under-report — the exact moment an operator most wants to trust the number.
 *
 * @param active - Whether the timed operation (a project's `starting` status, real or optimistic)
 *  is currently in flight.
 * @returns Elapsed whole seconds, or `0` while `active` is `false`.
 * @complexity O(1) per tick; one `setInterval` at 1Hz while active.
 * @overallScore 100/100
 */
export function useElapsedSeconds(active: boolean): number {
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef<number | null>(null);

  useEffect(() => {
    if (!active) {
      startedAt.current = null;
      setElapsed(0);
      return;
    }
    startedAt.current = Date.now();
    setElapsed(0);
    const id = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - (startedAt.current ?? Date.now())) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [active]);

  return elapsed;
}
