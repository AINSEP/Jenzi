import type { AppIntent, HttpClient, KeyValueStorage, Navigator } from '../../core/ports.ts';
import { formatBoardRoute, parseBoardRoute, type RouteConfig } from '../../core/routes.ts';

/** The web face's fetch-like client for core. */
export const http: HttpClient = (url, { timeoutMs, ...init }) => fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });

function memoryStorage(): KeyValueStorage {
  const values = new Map<string, string>();
  return {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async key => { values.delete(key); },
  };
}

/** Browser storage, or memory in an opaque preview origin that has none. No IndexedDB is claimed. */
export function createWebStorage({ window }: { window: Window }): KeyValueStorage {
  try {
    const storage = window.location.origin === 'null' ? null : window.localStorage;
    if (storage) return {
      getItem: async key => storage.getItem(key),
      setItem: async (key, value) => { storage.setItem(key, value); },
      removeItem: async key => { storage.removeItem(key); },
    };
  } catch { /* A blocked origin is treated like an opaque one. */ }
  return memoryStorage();
}

/** The Board item route lives in the same-document hash, so a refresh works on the static MPA origin.
 * @param input - The browser window.
 * @returns Intent navigation over hash history and popstate.
 */
export function createWebNavigator({ window }: { window: Window }): Navigator {
  const config: RouteConfig = {
    scheme: window.location.protocol.replace(/:$/, ''), authority: window.location.host, basePath: '/',
  };
  const listeners = new Set<(intent: AppIntent) => void>();
  function read(): AppIntent | null {
    const parsed = parseBoardRoute({ href: window.location.hash || window.location.pathname, config });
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

/** Bound the request key to the host's 128-character limit. */
export function createRequestKey(): () => string {
  let sequence = 0;
  return () => {
    sequence += 1;
    const unique = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Date.now().toString(36) + '-' + sequence.toString(36) + '-' + Math.random().toString(36).slice(2);
    return ('web-' + unique).slice(0, 128);
  };
}
