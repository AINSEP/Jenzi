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
  function read(): AppIntent | null {
    // Back to a hashless Board route is a Board intent, not a stale item.
    if (!window.location.hash) return { screen: 'board' };
    const parsed = parseBoardRoute({ href: window.location.hash, config });
    return parsed.ok ? parsed.route : null;
  }
  let currentIntent = read();
  function emit() {
    const intent = read();
    currentIntent = intent;
    if (intent) for (const listener of listeners) listener(intent);
  }
  window.addEventListener('popstate', emit);
  window.addEventListener('hashchange', emit);
  function write(intent: AppIntent, replace: boolean) {
    const hash = '#' + formatBoardRoute(intent);
    // replaceState keeps a consumed redirect out of history, so refresh does not replay it.
    if (replace) window.history.replaceState(null, '', hash);
    else window.location.hash = hash;
    currentIntent = intent;
  }
  return {
    navigate: intent => write(intent, false),
    replace: intent => write(intent, true),
    back: () => { window.history.back(); },
    current: () => currentIntent,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
