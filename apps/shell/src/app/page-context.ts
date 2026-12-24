import { useLayoutEffect } from 'react';
import { carriesAppId, shellPage, type PageContext } from '../shared/shell-pages';

// One route snapshot per renderer. Only the mounted page can publish its actual selection.
let active: { route: string; details: Partial<Omit<PageContext, 'route' | 'page'>> } | undefined;
let appRoute: { route: string; appId: string } | undefined;
const appWatchers = new Set<() => void>();
const pageAppChanged = () => { for (const changed of appWatchers) changed(); };

/** An address can name its app by slug, so the page's app is known only once the app list has arrived. */
export function watchPageApp(changed: () => void) {
  appWatchers.add(changed);
  return () => { appWatchers.delete(changed); };
}

export function usePageAppId(route: string, appId: string | undefined) {
  useLayoutEffect(() => {
    if (!appId) return;
    const snapshot = { route, appId };
    appRoute = snapshot;
    pageAppChanged();
    return () => {
      if (appRoute === snapshot) appRoute = undefined;
      pageAppChanged();
    };
  }, [route, appId]);
}

export function usePageDetails(route: string, details: Partial<Omit<PageContext, 'route' | 'page'>>) {
  useLayoutEffect(() => {
    const snapshot = { route, details };
    active = snapshot;
    return () => { if (active === snapshot) active = undefined; };
  });
}

export function readPageContext(): PageContext {
  const { pathname, search } = window.location;
  const path = pathname.replace(/\/+$/, '') || '/';
  const route = path + search;
  const page = shellPage(path);
  const details = active?.route === route ? active.details : undefined;
  const query = new URLSearchParams(search);
  const ref = carriesAppId(page) ? query.get('app') ?? undefined : undefined;
  const appId = appRoute?.route === route ? appRoute.appId : ref;
  // Server-side actions and preview repair keep validating the original UUID.
  if (!ref || !appId || ref === appId) return { route, page, appId, ...details };
  query.set('app', appId);
  return { route: path + '?' + query, page, appId, ...details };
}
