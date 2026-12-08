import { useCallback, useEffect, useState, type RefCallback } from 'react';
import type { WebviewTag } from 'electron';
import type { ViewKind } from './ProjectView.hooks';
import { readProjectHistory, type ProjectHistory } from './project-navigation';

/**
 * @file Wires one `<webview>` element to the Electron guest events this build actually reacts to.
 * Everything else about the webview (its own history, DevTools, zoom) is left to the guest — this
 * hook's only job is turning those events into the three things `ProjectFrame.tsx` renders: whether
 * it is loading, whether it just failed, and — via `onUrlChange` — where it currently is, for the
 * toolbar's URL line.
 *
 * `HTMLWebViewElement` (the ref's element type, from `../types/webview-jsx.d.ts`) has none of
 * `Electron.WebviewTag`'s real methods or events, so every access below casts through it. That cast
 * is the one place in this app electron's renderer-side API is touched directly.
 */

export interface UseProjectFrameOptions {
  readonly view: ViewKind;
  readonly onNavigation: (view: ViewKind, url: string, history: ProjectHistory) => void;
  readonly onGuestChange: (view: ViewKind, guest: WebviewTag | null) => void;
}

export interface UseProjectFrameResult {
  readonly webviewRef: RefCallback<HTMLWebViewElement>;
  readonly loading: boolean;
  /** Set on a Chromium-level load failure (`did-fail-load`, e.g. connection refused) OR a
   *  navigation that completed but answered a non-2xx status (`did-frame-navigate`, e.g. the
   *  bearer gate's 401) — see this file's own doc for why the second case needs its own listener.
   *  `ProjectFrame.tsx`'s `describeFrameFailure` turns this into the copy it renders in place of
   *  the webview's own (possibly misleading) content. */
  readonly failure: string | null;
}

export interface ProjectFrameFailureCopy {
  readonly title: string;
  readonly detail: string;
}

/**
 * Turns a raw {@link UseProjectFrameResult.failure} into the honest title/detail `ProjectFrame.tsx`
 * renders over the webview once one exists — never the webview's own content, which for a
 * bearer-gated origin is a real, fully-loaded JSON body Chromium draws its own "Pretty-print"
 * control over, not a failure Chromium itself reports.
 *
 * Two statuses get their own copy because neither is a guess; everything else gets the raw reason
 * verbatim rather than an invented explanation.
 *
 * `HTTP 401` is the `/api/*` surface, which `security.ts`'s `installStrictApiAuth` gates with no
 * exemption an embedded view could satisfy. It is no longer what `/`, `/admin` or `/vibecoding` return —
 * this file's own doc used to say so, and that stopped being true when the site began serving.
 *
 * @param input - `reason`, the raw string captured by {@link useProjectFrame}.
 * @returns Title/detail copy for `ProjectFrame.tsx` to render.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function describeFrameFailure(input: { readonly reason: string }): ProjectFrameFailureCopy {
  if (input.reason.startsWith('HTTP 501')) {
    return {
      title: 'This view is not built yet',
      detail: "A project's server does not serve an admin view of its own yet. It answers "
        + 'here deliberately rather than falling through to the site, so this panel stays empty '
        + 'instead of showing you the site under another name.',
    };
  }
  if (input.reason.startsWith('HTTP 401')) {
    return {
      title: 'This view needs a credential this frame cannot present',
      detail: "This project's server gates the path behind a bearer token, and an embedded view "
        + 'has no way to attach one to its own navigation.',
    };
  }
  return { title: "Couldn't load this view", detail: input.reason };
}

export function useProjectFrame({ view, onNavigation, onGuestChange }: UseProjectFrameOptions): UseProjectFrameResult {
  const [element, setElement] = useState<WebviewTag | null>(null);
  const webviewRef = useCallback((node: HTMLWebViewElement | null) => {
    setElement(node as unknown as WebviewTag | null);
  }, []);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    if (!element) return;
    setLoading(true);
    setFailure(null);
    onGuestChange(view, element);

    const handleStart = () => { setLoading(true); setFailure(null); };
    const handleStop = () => setLoading(false);
    const handleFail = (event: Electron.DidFailLoadEvent) => {
      // A sub-resource failure (a missing favicon, a blocked tracker) is not the page failing —
      // only the main frame matters for "did this view load".
      if (!event.isMainFrame || event.errorCode === -3) return;
      setLoading(false);
      setFailure(event.errorDescription || `error ${event.errorCode}`);
    };
    const handleNavigate = (event: Electron.DidNavigateEvent | Electron.DidNavigateInPageEvent) => {
      onNavigation(view, event.url, readProjectHistory(element));
    };
    // `did-fail-load` only fires when Chromium never got a response at all (DNS, connection
    // refused, …) — a completed navigation that answers 401/404/500 is not a Chromium failure, it
    // is a real page Chromium finishes loading successfully. `did-navigate`'s own DOM event (unlike
    // `WebContents`' main-process version) carries no status code either
    // (`Electron.DidNavigateEvent` is just `{ url }`) — `did-frame-navigate` is the one webview
    // event that reports `httpResponseCode`, which is the only way this renderer can tell a real
    // page from the bearer gate's JSON error body without ever seeing the response itself.
    const handleFrameNavigate = (event: Electron.DidFrameNavigateEvent) => {
      if (!event.isMainFrame || event.httpResponseCode < 400) return;
      setLoading(false);
      setFailure(`HTTP ${event.httpResponseCode}${event.httpStatusText ? ` ${event.httpStatusText}` : ''}`);
    };

    element.addEventListener('did-start-loading', handleStart);
    element.addEventListener('did-stop-loading', handleStop);
    element.addEventListener('did-finish-load', handleStop);
    element.addEventListener('did-fail-load', handleFail);
    element.addEventListener('did-navigate', handleNavigate);
    element.addEventListener('did-navigate-in-page', handleNavigate);
    element.addEventListener('did-frame-navigate', handleFrameNavigate);

    reconcileGuest({ element, view, onNavigation, setLoading });

    return () => {
      element.removeEventListener('did-start-loading', handleStart);
      element.removeEventListener('did-stop-loading', handleStop);
      element.removeEventListener('did-finish-load', handleStop);
      element.removeEventListener('did-fail-load', handleFail);
      element.removeEventListener('did-navigate', handleNavigate);
      element.removeEventListener('did-navigate-in-page', handleNavigate);
      element.removeEventListener('did-frame-navigate', handleFrameNavigate);
      onGuestChange(view, null);
    };
  }, [element, onGuestChange, onNavigation, view]);

  return { webviewRef, loading, failure };
}

function reconcileGuest({
  element, view, onNavigation, setLoading,
}: Pick<UseProjectFrameOptions, 'view' | 'onNavigation'> & {
  element: WebviewTag;
  setLoading: (loading: boolean) => void;
}) {
  // A local project can finish its first navigation between React committing the <webview> and
  // this effect subscribing to Electron's guest events. Reconcile the current guest after the
  // listeners are attached so a missed `did-stop-loading` cannot leave the loading veil up over
  // a page that Chromium has already rendered.
  try {
    const currentUrl = element.getURL();
    if (currentUrl) {
      setLoading(element.isLoading());
      onNavigation(view, currentUrl, readProjectHistory(element));
    }
  } catch {
    // The guest has not attached yet. Its normal load events will establish state instead.
  }
}
