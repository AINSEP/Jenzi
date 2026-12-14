import { useState } from 'react';
import { appKind, appKindLabels, hasReactWeb, platformFaces, type AppSummary } from '../../shared/contracts';
import { designPath } from '../../shared/design';
import { workspacePath } from '../../shared/paths';
import { appAdminPath, appAdminSection, carriesAppId, expoPath, pagePaths, shellPage, shippingPath, workspaceLandingPath, type AppAdminSection } from '../../shared/shell-pages';

export type SidebarTab = 'jenzi' | 'app';
/** A sidebar row. `admin` rows belong to the app's own Admin; `soon` ones open a being-built page. */
export type AppSection = { id: string; label: string; href: string; icon: string; active: boolean; admin?: boolean; soon?: boolean };
/** What the app tab can show: its sections, nothing chosen yet, or a deep link to a missing app. */
export type AppNavStatus = 'loading' | 'none' | 'unavailable' | 'ready';
export const allAppsValue = '__all';

/** The app a route names, on pages whose `?app=` belongs to them. Those routes open the app tab. */
export const routeAppId = (pathname: string, query: URLSearchParams) =>
  carriesAppId(shellPage(pathname)) ? query.get('app') ?? undefined : undefined;

declare const __JENZI_STORE_FIXTURE__: boolean;
export const mobileStoreFixture = (app: AppSummary) => typeof __JENZI_STORE_FIXTURE__ !== 'undefined' && __JENZI_STORE_FIXTURE__ &&
  !app.facesError && (app.faces ?? platformFaces(app.platform)).mobile;

export function appSections(app: AppSummary, pathname: string, query: URLSearchParams): AppSection[] {
  const workspace = pathname === pagePaths.workspace;
  const preview = workspace && query.get('tab') === 'preview';
  const sections: AppSection[] = [
    { id: 'app-build', label: 'Build', href: workspacePath(app.id), icon: 'hammer-line', active: workspace && !preview },
    { id: 'app-design', label: 'Design', href: designPath(app.id), icon: 'palette-line', active: pathname === pagePaths.design },
    { id: 'app-preview', label: 'Preview', href: workspaceLandingPath(app.id, 'Preview'), icon: 'eye-line', active: preview },
  ];
  // The Expo page (the phone QR) exists only for apps with a mobile face: Mobile and Both.
  if (!app.facesError && (app.faces ?? platformFaces(app.platform)).mobile) {
    sections.push({ id: 'app-expo', label: 'Expo', href: expoPath(app.id), icon: 'smartphone-line', active: pathname === pagePaths.expo });
  }
  sections.push({ id: 'app-secrets', label: 'Secrets', href: pagePaths.secrets + '?app=' + encodeURIComponent(app.id),
    icon: 'key-2-line', active: pathname === pagePaths.secrets });
  if (hasReactWeb(app) || mobileStoreFixture(app)) sections.push({ id: 'app-ship', label: 'Ship', href: shippingPath(app.id),
    icon: 'rocket-line', active: pathname === pagePaths.ship });
  const adminSection = pathname === pagePaths['app-admin'] ? appAdminSection(query.get('section')) : undefined;
  const localAdmin = pathname === pagePaths['app-admin'] && query.get('local') === '1';
  for (const [section, label, icon] of adminRows) {
    sections.push({ id: 'app-admin-' + section, label, href: appAdminPath(app.id, section, localAdmin), icon,
      active: adminSection === section, admin: true, soon: true });
  }
  return sections;
}

/** The app's own Admin, in the plan's order: who can sign in, what they publish, where it is kept. None is ready, so every row is Soon. */
const adminRows: readonly (readonly [AppAdminSection, string, string])[] = [
  ['people', 'People', 'team-line'], ['content', 'Content', 'article-line'],
  ['database', 'Database', 'database-2-line'], ['settings', 'App settings', 'settings-3-line'],
];

/** The same section of another app, so switching apps keeps the owner where they were. */
function switchTarget(next: AppSummary, sections: readonly AppSection[]) {
  const current = sections.find(section => section.active)?.id;
  const same = appSections(next, '', new URLSearchParams()).find(section => section.id === current);
  if (same) return same.href;
  return current === 'app-expo' ? workspaceLandingPath(next.id, 'Preview') : workspacePath(next.id);
}

/**
 * The sidebar's Jenzi | <app> tabs. The route picks the tab: app pages open the app tab, every
 * other page the Jenzi tab. The owner can look at the other tab without navigating until the
 * route changes. A deep link to an unknown or trashed app is unavailable; it never shows the last app.
 */
export function useAppNav({ apps, loading, activeApp, pathname, route, navigate }: {
  apps: readonly AppSummary[]; loading: boolean; activeApp: AppSummary | undefined;
  pathname: string; route: string; navigate: (routePath: string) => void;
}) {
  const query = new URLSearchParams(route.split('?')[1]);
  const linkedId = routeAppId(pathname, query);
  // Jenzi-wide Secrets has no app; Workspace and Design always belong to one.
  const appPage = Boolean(linkedId) || pathname === pagePaths.workspace || pathname === pagePaths.design;
  const routeTab: SidebarTab = appPage ? 'app' : 'jenzi';
  const [picked, setPicked] = useState({ route, tab: routeTab });
  if (picked.route !== route) setPicked({ route, tab: routeTab });
  const app = linkedId ? apps.find(item => item.id === linkedId) : activeApp;
  const status: AppNavStatus = app ? 'ready' : loading ? 'loading' : linkedId ? 'unavailable' : 'none';
  const sections = app ? appSections(app, appPage ? pathname : '', query) : [];
  const switchApp = (value: string) => {
    if (value === allAppsValue) return navigate(pagePaths.apps);
    const next = apps.find(item => item.id === value);
    if (next) navigate(switchTarget(next, sections));
  };
  const options = [
    // A native select needs an option for "none chosen"; it is the switcher's own name, not a hint.
    ...(app ? [] : [{ value: '', label: status === 'unavailable' ? 'Unavailable app' : 'Switch app', disabled: true }]),
    { value: allAppsValue, label: 'All apps' },
    ...apps.map(item => ({ value: item.id, label: item.name })),
  ];
  return {
    tab: picked.route === route ? picked.tab : routeTab,
    selectTab: (tab: SidebarTab) => setPicked({ route, tab }),
    app, status, sections, options, switcherValue: app?.id ?? '', switchApp,
    appLabel: app?.name ?? (status === 'unavailable' ? 'Unavailable app' : 'App'),
    facesError: app?.facesError,
    kindLabel: app && !app.facesError ? appKindLabels[appKind(app.faces ?? platformFaces(app.platform))] : undefined,
  };
}
export type AppNav = ReturnType<typeof useAppNav>;
