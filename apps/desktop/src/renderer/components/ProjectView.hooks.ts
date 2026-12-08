import { useCallback, useRef, useState } from 'react';
import type { WebviewTag } from 'electron';
import { useElapsedSeconds } from '../hooks/useElapsedSeconds';
import type { Project } from '../types';
import {
  NO_PROJECT_HISTORY,
  readProjectHistory,
  reloadProjectGuest,
  stepProjectHistory,
  type ProjectHistory,
} from './project-navigation';

/**
 * @file `ProjectView.tsx`'s own state: which embedded app is on screen, which have been
 * visited at least once, per-view reload requests, and the live URL each embedded view is actually
 * showing (as opposed to the URL it was launched with).
 *
 * Local rather than lifted to `App.hooks.ts`: `App.tsx` keeps a closed-tab's `ProjectView`
 * mounted-but-hidden for as long as the tab stays open (mirrors `apps/vibecoding/src/App.tsx`'s
 * treatment of its chat panel — see that file's own doc), so this state already survives switching
 * away and back without needing to live any higher.
 */

export type ViewKind = 'admin' | 'vibecoding';
export const VIEW_KINDS: readonly ViewKind[] = ['admin', 'vibecoding'];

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
  readonly reloadActiveView: () => void;
  readonly goBackActiveView: () => void;
  readonly goForwardActiveView: () => void;
  readonly historyByView: Record<ViewKind, ProjectHistory>;
  /** The URL each visited view is actually showing right now, updated as the guest navigates
   *  (`ProjectFrame.hooks.ts`'s `did-navigate`/`did-navigate-in-page` listeners). Falls back to the
   *  project's own declared URL until a view has navigated at least once. */
  readonly liveUrls: Partial<Record<ViewKind, string>>;
  readonly reportNavigation: (view: ViewKind, url: string, history: ProjectHistory) => void;
  readonly registerGuest: (view: ViewKind, guest: WebviewTag | null) => void;
}

export function useProjectView(project: Project): UseProjectViewResult {
  const [activeView, setActiveViewState] = useState<ViewKind>('vibecoding');
  const [visitedViews, setVisitedViews] = useState<ReadonlySet<ViewKind>>(new Set<ViewKind>(['vibecoding']));
  const setActiveView = useCallback((view: ViewKind) => {
    setActiveViewState(view);
    setVisitedViews((prev) => (prev.has(view) ? prev : new Set(prev).add(view)));
  }, []);

  const navigation = useGuestNavigation(activeView);
  const startingElapsed = useElapsedSeconds(project.status === 'starting');

  return { activeView, setActiveView, visitedViews, startingElapsed, ...navigation };
}

function useGuestNavigation(activeView: ViewKind) {
  const [liveUrls, setLiveUrls] = useState<Partial<Record<ViewKind, string>>>({});
  const [historyByView, setHistoryByView] = useState<Record<ViewKind, ProjectHistory>>({
    admin: NO_PROJECT_HISTORY,
    vibecoding: NO_PROJECT_HISTORY,
  });
  const guests = useRef<Partial<Record<ViewKind, WebviewTag>>>({});

  const reloadActiveView = useCallback(() => {
    reloadProjectGuest(guests.current[activeView]);
  }, [activeView]);

  const goBackActiveView = useCallback(() => {
    stepProjectHistory({ guest: guests.current[activeView], direction: 'back' });
  }, [activeView]);

  const goForwardActiveView = useCallback(() => {
    stepProjectHistory({ guest: guests.current[activeView], direction: 'forward' });
  }, [activeView]);

  const reportNavigation = useCallback((view: ViewKind, url: string, history: ProjectHistory) => {
    setLiveUrls((prev) => (prev[view] === url ? prev : { ...prev, [view]: url }));
    setHistoryByView((prev) => {
      const current = prev[view];
      return current.canGoBack === history.canGoBack && current.canGoForward === history.canGoForward
        ? prev
        : { ...prev, [view]: history };
    });
  }, []);

  const registerGuest = useCallback((view: ViewKind, guest: WebviewTag | null) => {
    if (guest) guests.current[view] = guest;
    else delete guests.current[view];
    const history = readProjectHistory(guest);
    setHistoryByView((prev) => ({ ...prev, [view]: history }));
  }, []);

  return {
    reloadActiveView, goBackActiveView, goForwardActiveView, historyByView,
    liveUrls, reportNavigation, registerGuest,
  };
}
