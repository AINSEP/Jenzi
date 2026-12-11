import type { Board, BoardStore } from './types.ts';

/** Make an independent board store for one app root.
 * @returns External store that ignores stale responses.
 */
export function createBoardStore(): BoardStore {
  let value: Board | null = null;
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    subscribe: (notify) => { listeners.add(notify); return () => { listeners.delete(notify); }; },
    accept: (snapshot) => {
      if (value && snapshot.revision <= value.revision) return;
      value = snapshot;
      for (const notify of listeners) notify();
    },
  };
}
