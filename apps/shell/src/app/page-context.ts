import { useLayoutEffect } from 'react';
import { carriesAppId, shellPage, type PageContext } from '../shared/shell-pages';

// One route snapshot per renderer. Only the mounted page can publish its actual selection.
let active: { route: string; details: Partial<Omit<PageContext, 'route' | 'page'>> } | undefined;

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
  const appId = carriesAppId(page) ? new URLSearchParams(search).get('app') ?? undefined : undefined;
  return { route, page, appId, ...details };
}
