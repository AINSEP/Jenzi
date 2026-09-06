import { useEffect, useRef, useState, type RefObject } from 'react';
import type { WebviewTag } from 'electron';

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
  /** Bumped by `ProjectView.hooks.ts` whenever the operator clicks Reload for this view; any change
   *  after mount triggers a real `webview.reload()`. */
  readonly reloadToken: number;
  readonly onUrlChange: (url: string) => void;
}

export interface UseProjectFrameResult {
  readonly webviewRef: RefObject<HTMLWebViewElement | null>;
  readonly loading: boolean;
  readonly failure: string | null;
}

export function useProjectFrame({ reloadToken, onUrlChange }: UseProjectFrameOptions): UseProjectFrameResult {
  const webviewRef = useRef<HTMLWebViewElement>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  /** The token value at mount, so the very first render (token unchanged) is not mistaken for a
   *  reload request. */
  const lastSeenToken = useRef(reloadToken);

  useEffect(() => {
    const element = webviewRef.current as unknown as WebviewTag | null;
    if (!element) return;

    const handleStart = () => { setLoading(true); setFailure(null); };
    const handleStop = () => setLoading(false);
    const handleFail = (event: Electron.DidFailLoadEvent) => {
      // A sub-resource failure (a missing favicon, a blocked tracker) is not the page failing —
      // only the main frame matters for "did this view load".
      if (!event.isMainFrame) return;
      setLoading(false);
      setFailure(event.errorDescription || `error ${event.errorCode}`);
    };
    const handleNavigate = (event: Electron.DidNavigateEvent | Electron.DidNavigateInPageEvent) => {
      onUrlChange(event.url);
    };

    element.addEventListener('did-start-loading', handleStart);
    element.addEventListener('did-stop-loading', handleStop);
    element.addEventListener('did-fail-load', handleFail);
    element.addEventListener('did-navigate', handleNavigate);
    element.addEventListener('did-navigate-in-page', handleNavigate);
    return () => {
      element.removeEventListener('did-start-loading', handleStart);
      element.removeEventListener('did-stop-loading', handleStop);
      element.removeEventListener('did-fail-load', handleFail);
      element.removeEventListener('did-navigate', handleNavigate);
      element.removeEventListener('did-navigate-in-page', handleNavigate);
    };
    // Re-attaches if the element identity ever changes (a fresh `<webview>` mount); `onUrlChange`
    // is `ProjectView.hooks.ts`'s stable `setLiveUrl` closure, included for correctness.
  }, [onUrlChange]);

  useEffect(() => {
    if (reloadToken === lastSeenToken.current) return; // mount, not a real reload request
    lastSeenToken.current = reloadToken;
    (webviewRef.current as unknown as WebviewTag | null)?.reload();
  }, [reloadToken]);

  return { webviewRef, loading, failure };
}
