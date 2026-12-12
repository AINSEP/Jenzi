import { AppState, BackHandler, Linking } from 'react-native';
import type { AppIntent, HttpClient, KeyValueStorage, Navigator } from '../../core/ports.ts';
import { formatBoardRoute, parseBoardRoute, type RouteConfig } from '../../core/routes.ts';

/** The phone face's fetch-like client for core. */
export const http: HttpClient = async (url, { timeoutMs, ...init }) => {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetch(url, { ...init, signal: controller.signal }); }
  finally { clearTimeout(deadline); }
};

function memoryStorage(): KeyValueStorage {
  const values = new Map<string, string>();
  return {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async key => { values.delete(key); },
  };
}

/** The fixture adds no native store: this is memory for the app's lifetime, with no durability claim. */
export function createMobileStorage(): KeyValueStorage { return memoryStorage(); }

type LinkingAdapter = {
  getInitialURL(): Promise<string | null>;
  addEventListener(type: 'url', listener: (event: { url: string }) => void): { remove(): void };
};
type BackHandlerAdapter = {
  addEventListener(type: 'hardwareBackPress', listener: () => boolean): { remove(): void };
};
type AppStateAdapter = {
  addEventListener(type: 'change', listener: (state: string) => void): { remove(): void };
};

/** Adapt React Native deep links, the back button and resume to the shared Board intents.
 * @param input - The platform adapters and the one explicitly bound Expo Go origin.
 * @returns Intent navigation with cold and warm link deduplication.
 */
export function createMobileNavigator({ linking = Linking, backHandler = BackHandler, appState = AppState, expoGoOrigin }: {
  linking?: LinkingAdapter; backHandler?: BackHandlerAdapter; appState?: AppStateAdapter; expoGoOrigin?: string;
}): Navigator {
  const config: RouteConfig = { scheme: 'jenzi', authority: 'fieldnotes', basePath: '/', expoGoOrigin };
  const listeners = new Set<(intent: AppIntent) => void>();
  let currentIntent: AppIntent | null = null;
  let deliveredHref: string | null = null;

  function deliver(href: string) {
    // Cold start and a warm URL event can carry the same link, and resume can replay it.
    if (href === deliveredHref) return;
    deliveredHref = href;
    const parsed = parseBoardRoute({ href, config });
    if (!parsed.ok) return;
    currentIntent = parsed.route;
    for (const listener of listeners) listener(parsed.route);
  }

  function readInitial() {
    void linking.getInitialURL().then(url => { if (url) deliver(url); }).catch(() => { /* No link is not an error. */ });
  }
  readInitial();
  linking.addEventListener('url', ({ url }) => deliver(url));
  backHandler.addEventListener('hardwareBackPress', () => {
    if (currentIntent?.screen !== 'boardItem') return false;
    commit({ screen: 'board' });
    return true;
  });
  appState.addEventListener('change', state => { if (state === 'active') readInitial(); });

  function commit(intent: AppIntent) {
    if (currentIntent?.screen === intent.screen && JSON.stringify(currentIntent) === JSON.stringify(intent)) return;
    currentIntent = intent;
    deliveredHref = formatBoardRoute(intent);
    for (const listener of listeners) listener(intent);
  }

  return {
    navigate: commit,
    replace: commit,
    back() {
      if (currentIntent?.screen !== 'boardItem') return;
      commit({ screen: 'board' });
    },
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
    return ('mobile-' + Date.now().toString(36) + '-' + sequence.toString(36) + '-' + Math.random().toString(36).slice(2)).slice(0, 128);
  };
}
