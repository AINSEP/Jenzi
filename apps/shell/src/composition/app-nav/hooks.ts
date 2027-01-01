import { useState } from 'react';
import { appByRoute, appDisplayName } from '../../../composition/app-catalog';
import { appKind, appKindLabels, platformFaces, supportsLocalAppBackend, type AppSummary } from '../../shared/contracts';
import { designPath } from '../../shared/design';
import { workspacePath } from '../../shared/paths';
import { appAdminPath, appAdminSection, carriesAppId, expoPath, pagePaths, shellPage, shippingPath, workspaceLandingPath, type AppAdminSection } from '../../shared/shell-pages';

export type SidebarTab = 'jenzi' | 'app';
/** A sidebar row. `admin` rows belong to the app's own Admin; `soon` ones open a being-built page. */
export type AppSection = { id: string; label: string; href: string; icon: string; active: boolean; admin?: boolean; soon?: boolean };
/** What the app tab can show: its sections, nothing chosen yet, or a deep link to a missing app. */
export type AppNavStatus = 'loading' | 'none' | 'failed' | 'unavailable' | 'ready';
export const allAppsValue = '__all';

/** The app a route names, on pages whose `?app=` belongs to them. Those routes open the app tab. */
export const routeAppId = (pathname: string, query: URLSearchParams) =>
  carriesAppId(shellPage(pathname)) ? query.get('app') ?? undefined : undefined;

declare const __JENZI_STORE_FIXTURE__: boolean;
export const mobileStoreFixture = (app: AppSummary) => typeof __JENZI_STORE_FIXTURE__ !== 'undefined' && __JENZI_STORE_FIXTURE__ &&
  !app.facesError && (app.faces ?? platformFaces(app.platform)).mobile;

export function appSections(app: AppSummary, pathname: string, query: URLSearchParams): AppSection[] {
  const workspace = pathname === pagePaths.workspace;
  const ref = app.slug ?? app.id;
  const sections: AppSection[] = [
    { id: 'app-build', label: 'Build', href: workspacePath(ref), icon: 'hammer-line', active: workspace },
    { id: 'app-design', label: 'Design canvas', href: designPath(ref), icon: 'palette-line', active: pathname === pagePaths.design },
  ];
  // The Expo page (the phone QR) exists only for apps with a mobile face: Mobile and Both.
  if (!app.facesError && (app.faces ?? platformFaces(app.platform)).mobile) {
    sections.push({ id: 'app-expo', label: 'Expo', href: expoPath(ref), icon: 'smartphone-line', active: pathname === pagePaths.expo });
  }
  sections.push({ id: 'app-secrets', label: 'Secrets', href: shippingPath(ref),
    icon: 'lock-password-line', active: pathname === pagePaths.secrets });
  if (!app.facesError) sections.push({ id: 'app-media', label: 'Media', href: pagePaths.media + '?app=' + encodeURIComponent(ref),
    icon: 'image-line', active: pathname === pagePaths.media, admin: true });
  const adminSection = pathname === pagePaths['app-admin'] ? appAdminSection(query.get('section')) : undefined;
  const localAdmin = pathname === pagePaths['app-admin'] && query.get('local') === '1';
  // People, Content and Database work where local Admin does (managed apps); elsewhere they are still being built.
  const unbuilt = !supportsLocalAppBackend(app);
  for (const [section, label, icon] of adminRows) {
    sections.push({ id: 'app-admin-' + section, label, href: appAdminPath(ref, section, localAdmin), icon,
      active: adminSection === section, admin: true, soon: unbuilt && section !== 'settings' });
  }
  return sections;
}

/** The app's own Admin, in the plan's order: who can sign in, what they publish, where it is kept. App settings also host the assistant plugin switches. */
const adminRows: readonly (readonly [AppAdminSection, string, string])[] = [
  ['people', 'People', 'team-line'], ['content', 'Content', 'article-line'],
  ['database', 'Database', 'database-2-line'], ['settings', 'App settings', 'equalizer-line'],
];

/** The same section of another app, so switching apps keeps the owner where they were. */
function switchTarget(next: AppSummary, sections: readonly AppSection[]) {
  const current = sections.find(section => section.active)?.id;
  const same = appSections(next, '', new URLSearchParams()).find(section => section.id === current);
  if (same) return same.href;
  const ref = next.slug ?? next.id;
  return current === 'app-expo' ? workspaceLandingPath(ref, 'Preview') : workspacePath(ref);
}

/**
 * The sidebar's Jenzi | <app> tabs. The route picks the tab: app pages open the app tab, every
 * other page the Jenzi tab. The owner can look at the other tab without navigating until the
 * route changes. A deep link to an unknown or trashed app is unavailable; it never shows the last app.
 */
export function useAppNav({ apps, loading, failed = false, activeApp, pathname, route, hasSelection, navigate }: {
  apps: readonly AppSummary[]; loading: boolean; failed?: boolean; activeApp: AppSummary | undefined;
  hasSelection: boolean; pathname: string; route: string; navigate: (routePath: string) => void;
}) {
  const query = new URLSearchParams(route.split('?')[1]);
  const linkedId = routeAppId(pathname, query);
  // Jenzi-wide Secrets has no app; Workspace and Design always belong to one.
  const appPage = Boolean(linkedId) || pathname === pagePaths.workspace || pathname === pagePaths.design;
  const routeTab: SidebarTab = appPage ? 'app' : 'jenzi';
  const [picked, setPicked] = useState({ route, tab: routeTab });
  if (picked.route !== route) setPicked({ route, tab: routeTab });
  const app = linkedId ? appByRoute(apps, linkedId) : activeApp;
  // A list that could not be read says nothing about whether the linked app exists.
  const status: AppNavStatus = app ? 'ready' : loading ? 'loading' : !linkedId ? 'none' : failed ? 'failed' : 'unavailable';
  const sections = app ? appSections(app, appPage ? pathname : '', query) : [];
  const switchApp = (value: string) => {
    if (value === allAppsValue) return navigate(pagePaths.apps);
    const next = apps.find(item => item.id === value);
    if (next && pathname === pagePaths.workspace && query.get('tab') === 'preview') {
      return navigate(workspaceLandingPath(next.slug ?? next.id, 'Preview'));
    }
    if (next) navigate(switchTarget(next, sections));
  };
  const options = [
    // A native select needs an option for "none chosen"; it is the switcher's own name, not a hint.
    ...(app ? [] : [{ value: '', label: status === 'unavailable' ? 'Unavailable app' : 'Switch app', disabled: true }]),
    { value: allAppsValue, label: 'All apps' },
    ...apps.map(item => ({ value: item.id, label: appDisplayName(item, apps) })),
  ];
  return {
    tab: picked.route === route ? picked.tab : routeTab,
    selectTab: (tab: SidebarTab) => {
      // With no app chosen the App tab has nothing to show, so the Apps list opens to pick one.
      const pickApp = tab === 'app' && (status === 'none' || (status === 'loading' && !hasSelection && !linkedId));
      setPicked({ route: pickApp ? pagePaths.apps : route, tab });
      if (pickApp) navigate(pagePaths.apps);
    },
    app, status, sections, options, switcherValue: app?.id ?? '', switchApp,
    appLabel: app?.name ?? (status === 'unavailable' ? 'Unavailable app' : 'App'),
    facesError: app?.facesError,
    kindLabel: app && !app.facesError ? appKindLabels[appKind(app.faces ?? platformFaces(app.platform))] : undefined,
  };
}
export type AppNav = ReturnType<typeof useAppNav>;
