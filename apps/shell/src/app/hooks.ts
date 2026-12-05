import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAdminTheme, type AdminShellSessionController, type AdminThemePreferenceStorePort } from '@jini-ai/admin/react/shell';
import { createAdminShellNavigation } from '@jini-ai/admin/browser/shell-navigation';
import { useApps } from '../features/apps';
import { applyAdminTheme, defaultAdminTheme, resolveColorScheme } from '@jini-ai/ui/theme';
import { invoke } from '../shared/api';
import { workspacePath } from '../shared/paths';

export const navigation = createAdminShellNavigation({ location: window.location, window, document });
const base = '';
const subscribe = (onChange: () => void) => navigation.subscribe({ base, onChange });
const readRoute = () => navigation.readRoute({ base });
const openApp = (id: string) => navigation.navigate({ base, routePath: workspacePath(id) });
const localSession: AdminShellSessionController = {
  state: { status: 'authenticated', session: { user: { id: 'local', username: 'Local operator' } } },
  refresh: async () => {}, logout: async () => {},
};

export function useLocalSession() { return localSession; }

export function useShell() {
  const route = useSyncExternalStore(subscribe, readRoute);
  const pathname = new URL(route, window.location.origin).pathname.replace(/\/+$/, '') || '/';
  const apps = useApps({ invoke, openApp, route: pathname });
  const query = new URL(route, window.location.origin).searchParams;
  const requestedId = query.get('app');
  const [lastId, setLastId] = useState(() => sessionStorage.getItem('jenzi-current-app'));
  const activeApp = apps.apps.find(({ id }) => id === (requestedId ?? lastId));
  useEffect(() => {
    if (!requestedId || activeApp?.id !== requestedId) return;
    sessionStorage.setItem('jenzi-current-app', requestedId);
    setLastId(requestedId);
  }, [activeApp?.id, requestedId]);
  return { apps, activeApp, pathname };
}

export const themeEnvironment = {
  target: document.documentElement,
  document,
  matchMedia: (query: string) => window.matchMedia(query),
};

export const themePreferenceStore: AdminThemePreferenceStorePort = {
  read() {
    try {
      const value = localStorage.getItem('jenzi-shell-color-scheme');
      return value === 'light' || value === 'dark' ? value : null;
    } catch {
      return null;
    }
  },
  write({ preference }) {
    try {
      localStorage.setItem('jenzi-shell-color-scheme', preference);
    } catch {
      // The shell still applies the pick for the current session.
    }
  },
};

const themeKit = { applyAdminTheme, defaultAdminTheme, resolveColorScheme };

export const useShellTheme: typeof useAdminTheme = (scope, options) =>
  useAdminTheme(scope, { ...options, useThemeKit: () => themeKit });
