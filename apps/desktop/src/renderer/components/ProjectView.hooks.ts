import { useCallback, useState } from 'react';
import { useElapsedSeconds } from '../hooks/useElapsedSeconds';
import type { Project } from '../types';

/**
 * @file `ProjectView.tsx`'s own state: which of the three views is on screen, which have been
 * visited at least once, per-view reload requests, and the live URL each embedded view is actually
 * showing (as opposed to the URL it was launched with).
 *
 * Local rather than lifted to `App.hooks.ts`: `App.tsx` keeps a closed-tab's `ProjectView`
 * mounted-but-hidden for as long as the tab stays open (mirrors `apps/studio/src/App.tsx`'s
 * treatment of its chat panel — see that file's own doc), so this state already survives switching
 * away and back without needing to live any higher.
 */

export type ViewKind = 'admin' | 'site' | 'studio';
export const VIEW_KINDS: readonly ViewKind[] = ['admin', 'site', 'studio'];

export interface UseProjectViewResult {
  readonly activeView: ViewKind;
  readonly setActiveView: (view: ViewKind) => void;
  /** Views switched to at least once. `ProjectFrame` only mounts a `<webview>` once its view
   *  appears here, so opening a tab does not spin up three guest processes for two views nobody
   *  looked at. Once true for a view it stays true for the tab's lifetime, so a revisited view keeps
   *  its scroll position and session instead of reloading. */
  readonly visitedViews: ReadonlySet<ViewKind>;
  /** Seconds elapsed while `project.status === 'starting'` — drives the "not running yet" panel's
   *  pending message. */
  readonly startingElapsed: number;
  /** Bumped by {@link reloadActiveView}; `ProjectFrame.hooks.ts` watches its own view's token and
   *  calls the underlying webview's `reload()` whenever it changes after mount. A counter rather
   *  than a boolean so two reloads in a row (before the first one's effect has re-run) are both
   *  seen as distinct changes. */
  readonly reloadTokens: Record<ViewKind, number>;
  readonly reloadActiveView: () => void;
  /** The URL each visited view is actually showing right now, updated as the guest navigates
   *  (`ProjectFrame.hooks.ts`'s `did-navigate`/`did-navigate-in-page` listeners). Falls back to the
   *  project's own declared URL until a view has navigated at least once. */
  readonly liveUrls: Partial<Record<ViewKind, string>>;
  readonly setLiveUrl: (view: ViewKind, url: string) => void;
}

export function useProjectView(project: Project): UseProjectViewResult {
  const [activeView, setActiveViewState] = useState<ViewKind>('site');
  const [visitedViews, setVisitedViews] = useState<ReadonlySet<ViewKind>>(new Set<ViewKind>(['site']));
  const [reloadTokens, setReloadTokens] = useState<Record<ViewKind, number>>({ admin: 0, site: 0, studio: 0 });
  const [liveUrls, setLiveUrls] = useState<Partial<Record<ViewKind, string>>>({});

  const setActiveView = useCallback((view: ViewKind) => {
    setActiveViewState(view);
    setVisitedViews((prev) => (prev.has(view) ? prev : new Set(prev).add(view)));
  }, []);

  const reloadActiveView = useCallback(() => {
    setReloadTokens((prev) => ({ ...prev, [activeView]: prev[activeView] + 1 }));
  }, [activeView]);

  const setLiveUrl = useCallback((view: ViewKind, url: string) => {
    setLiveUrls((prev) => (prev[view] === url ? prev : { ...prev, [view]: url }));
  }, []);

  const startingElapsed = useElapsedSeconds(project.status === 'starting');

  return { activeView, setActiveView, visitedViews, startingElapsed, reloadTokens, reloadActiveView, liveUrls, setLiveUrl };
}
