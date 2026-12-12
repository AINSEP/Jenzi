import type { AppIntent, HttpClient, Navigator } from '../../core/ports.ts';
import { formatBoardRoute, parseBoardRoute, type RouteConfig } from '../../core/routes.ts';

/** The web face's fetch-like client for core. */
export const http: HttpClient = (url, { timeoutMs, ...init }) => fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });

/** The Board item route lives in the same-document hash, so a refresh works on the static MPA origin.
 * The design query and the document path are never rewritten.
 * @param input - The browser window.
 * @returns Intent navigation over hash history and popstate.
 */
export function createWebNavigator({ window }: { window: Window }): Navigator {
  const config: RouteConfig = {
    scheme: window.location.protocol.replace(/:$/, ''), authority: window.location.host, basePath: '/',
  };
  const listeners = new Set<(intent: AppIntent) => void>();
  function hashRoute(): AppIntent | null {
    // Back to a hashless Board route is a Board intent, not a stale item.
    if (!window.location.hash) return { screen: 'board' };
    const parsed = parseBoardRoute({ href: window.location.hash, config });
    return parsed.ok ? parsed.route : null;
  }
  let currentIntent = hashRoute();
  function publish(intent: AppIntent) {
    if (currentIntent?.screen === intent.screen && JSON.stringify(currentIntent) === JSON.stringify(intent)) return;
    currentIntent = intent;
    for (const listener of listeners) listener(intent);
  }
  function emit() {
    const next = hashRoute();
    // A non-route anchor such as the Skip to tasks heading keeps the existing route snapshot.
    if (next) publish(next);
  }
  window.addEventListener('popstate', emit);
  window.addEventListener('hashchange', emit);
  function write(intent: AppIntent, replace: boolean) {
    const hash = '#' + formatBoardRoute(intent);
    if (replace) {
      // replaceState fires no hash or pop event, so publish the actual route change here.
      window.history.replaceState(null, '', hash);
      publish(intent);
    } else {
      window.location.hash = hash;
      // The browser fires hashchange later; keep the snapshot current now.
      publish(intent);
    }
  }
  return {
    navigate: intent => write(intent, false),
    replace: intent => write(intent, true),
    back: () => {
      // The visible Back to board stays in this document. Ordinary browser Back is still handled by popstate.
      if (currentIntent?.screen === 'boardItem') write({ screen: 'board' }, true);
      else window.history.back();
    },
    current: () => currentIntent,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
