import { AppState, BackHandler, Linking } from 'react-native';
import type { HttpClient, Navigator } from '../../core/ports.ts';
import { createIntentSession } from './intents.ts';

/** The phone face's fetch-like client for core. */
export const http: HttpClient = async (url, { timeoutMs, ...init }) => {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetch(url, { ...init, signal: controller.signal }); }
  finally { clearTimeout(deadline); }
};

type LinkingAdapter = {
  // React Native's public declaration allows an absent initial URL to be undefined as well as null.
  getInitialURL(): Promise<string | null | undefined>;
  addEventListener(type: 'url', listener: (event: { url: string }) => void): { remove(): void };
};
type BackHandlerAdapter = {
  addEventListener(type: 'hardwareBackPress', listener: () => boolean): { remove(): void };
};
type AppStateAdapter = {
  addEventListener(type: 'change', listener: (state: string) => void): { remove(): void };
};

/** Bind React Native deep links, the back button and resume to the shared Board intents.
 * @param input - The platform adapters and the one explicitly bound Expo Go origin.
 * @returns Intent navigation over the pure intent session.
 */
export function createMobileNavigator({ linking = Linking, backHandler = BackHandler, appState = AppState, expoGoOrigin }: {
  linking?: LinkingAdapter; backHandler?: BackHandlerAdapter; appState?: AppStateAdapter; expoGoOrigin?: string;
}): Navigator {
  const session = createIntentSession({
    config: { scheme: 'jenzi', authority: 'fieldnotes', basePath: '/', expoGoOrigin },
    // Normalize an absent URL at the native boundary; the intent session only sees string or null.
    readInitialUrl: () => linking.getInitialURL().then(url => url ?? null),
  });
  void session.initial();
  linking.addEventListener('url', ({ url }) => session.warm(url));
  backHandler.addEventListener('hardwareBackPress', () => {
    if (session.current()?.screen !== 'boardItem') return false;
    session.back();
    return true;
  });
  appState.addEventListener('change', state => { if (state === 'active') session.resume(); });
  return {
    navigate: intent => session.navigate(intent),
    replace: intent => session.navigate(intent),
    back: () => { session.back(); },
    current: () => session.current(),
    subscribe: listener => session.subscribe(listener),
  };
}
