import { useEffect, useSyncExternalStore } from 'react';
import { createAdminShellNavigation } from '@jini-ai/admin/browser/shell-navigation';
import { resolveAddonsRoute } from '@jini-ai/admin/shell/lib/addons-routes';
import { addonsPaths, connectorTabs } from '../shared/shell-pages';

export type HistoryDirection = 'back' | 'forward';

/** Tag only same-document entries made through the shell router. A reload starts a new trail. */
const marker = crypto.randomUUID();
const history = window.history;
let end = 0;
let started = false;
let lastOwnedIndex = 0;
const state = () => history.state?.jenziHistory;
const position = () => started && state()?.marker === marker ? Number(state().index) : -1;
const mark = (index: number, data?: object) => ({ ...data, jenziHistory: { marker, index } });
function start() {
  if (started) return;
  history.replaceState(mark(0, history.state), '');
  started = true;
}
const navigationHistory = {
  pushState(data: object | undefined, unused: string, url?: string | URL | null) {
    start();
    const next = position() + 1;
    history.pushState(mark(next, data), unused, url);
    end = next;
    lastOwnedIndex = next;
  },
  replaceState(data: object | undefined, unused: string, url?: string | URL | null) {
    start();
    history.replaceState(mark(Math.max(0, position()), data), unused, url);
  },
} as History;

export const navigation = createAdminShellNavigation({
  location: window.location, document,
  window: { location: window.location, history: navigationHistory,
    dispatchEvent: window.dispatchEvent.bind(window), addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window) },
});
export function addonsRoute(routePath: string) {
  const [path, search] = routePath.split('?');
  const query = new URLSearchParams(search);
  // Old bookmarks for connector management keep their destination after the split.
  const oldConnectorTab = [connectorTabs.external, 'always-allow'].includes(query.get('tab') ?? '');
  if (path === '/integrations' || (path === addonsPaths.integrations && oldConnectorTab)) {
    query.set('tab', connectorTabs.external);
    return { matchPath: '/connectors', redirectPath: addonsPaths.connectors + '?' + query };
  }
  return resolveAddonsRoute({ routePath, policy: { section: 'addons', panelPaths: addonsPaths } });
}
export const panelNavigation: typeof navigation = {
  ...navigation,
  readRoute: args => addonsRoute(navigation.readRoute(args)).matchPath,
};
const subscribe = (onChange: () => void) => {
  start();
  return navigation.subscribe({ base: '', onChange: () => {
    if (position() >= 0) lastOwnedIndex = position();
    onChange();
  } });
};
export function replacePluginAlias(routePath: string) {
  // The Jini padlock pushed a same-document entry without Jenzi's marker.
  // Adopt that entry before replacing it so Back lands on Agent plugins.
  if (started && position() < 0) {
    lastOwnedIndex += 1;
    end = lastOwnedIndex;
    history.replaceState(mark(lastOwnedIndex, history.state), '');
  }
  navigation.navigate({ base: '', routePath }, { replace: true });
}
const canBack = () => position() > 0;
const canForward = () => position() >= 0 && position() < end;

export function stepPageHistory(direction: HistoryDirection) {
  if (direction === 'back' ? canBack() : canForward()) history.go(direction === 'back' ? -1 : 1);
}

export function useHistoryNav() {
  const back = useSyncExternalStore(subscribe, canBack);
  const forward = useSyncExternalStore(subscribe, canForward);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.shiftKey || event.altKey || !(event.metaKey || event.ctrlKey)
        || !['[', ']'].includes(event.key) || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      if (!event.repeat) stepPageHistory(event.key === '[' ? 'back' : 'forward');
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  return { back, forward };
}
