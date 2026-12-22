import type { ReactNode } from 'react';
import { Sidebar, useSidebar, type SidebarNavProps } from '@jini-ai/admin/react';
import { RemixIcon, useT } from '@jini-ai/ui';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Badge, Select } from '@jini-ai/ui-kit/react';
import { PageHeader } from '../../shared/PageHeader';
import type { AppNav, SidebarTab } from './hooks';
import './app-nav.css';

export { allAppsValue, routeAppId, useAppNav, type AppNav } from './hooks';

const unavailable = 'This app isn’t available';
const unavailableHelp = 'It may have been moved to Trash, or the link is wrong. Pick another app.';

/** The app's own sections as sidebar rows. In the icon rail the app name is the group divider. */
function AppSections({ nav }: { nav: AppNav }) {
  const t = useT();
  const { collapsed, railTooltipProps } = useSidebar();
  const byId = new Map(nav.sections.map(section => [section.id, section]));
  const rows = (admin: boolean) => nav.sections.filter(section => Boolean(section.admin) === admin)
    .map(({ id, label, href }) => ({ id, label: t(label), href }));
  const groups = [{ label: collapsed ? nav.appLabel : undefined, items: rows(false) },
    { label: collapsed ? undefined : t('App admin'), items: rows(true) }].filter(group => group.items.length);
  const renderItem: NonNullable<SidebarNavProps['renderItem']> = (item) => {
    const section = byId.get(item.id);
    const active = Boolean(section?.active);
    // Chromium can append the CSS-generated "Soon" badge to the link's accessible name.
    return <a className={active ? 'cms-item active' : 'cms-item'} href={section?.href}
      aria-label={section?.soon ? item.label : undefined}
      aria-current={active ? 'page' : undefined} data-soon={section?.soon ? t('Soon') : undefined} {...railTooltipProps(item.label)}>
      <RemixIcon name={section?.icon ?? 'file-line'} size={16} /><span>{item.label}</span>
    </a>;
  };
  return <Sidebar.Nav groups={groups} renderItem={renderItem} />;
}

/** A native select of every app plus All apps. As the app tab's header it reads as the app's name. */
function AppSwitcher({ nav, header = false }: { nav: AppNav; header?: boolean }) {
  const t = useT();
  return <Select className={header ? 'jenzi-app-switcher jenzi-app-nav-name' : 'jenzi-app-switcher'} label={t('Switch app')} value={nav.switcherValue}
    options={nav.options.map(option => ({ ...option, label: t(option.label) }))}
    onValueChange={({ value }) => nav.switchApp(value)} />;
}

/** The app tab: who you are working on, where it runs, and that app's real sections. */
function AppPanel({ nav }: { nav: AppNav }) {
  const t = useT();
  if (nav.status === 'ready') return <>
    <div className="jenzi-app-nav-head">
      <AppSwitcher nav={nav} header />
      {nav.kindLabel ? <Badge className="jenzi-app-nav-kind">{t(nav.kindLabel)}</Badge> : null}
      <Badge tone="info" className="jenzi-app-nav-env">{t('Local')}</Badge>
    </div>
    {nav.facesError && <p className="page-error" role="alert">{nav.facesError}</p>}
    <AppSections nav={nav} />
  </>;
  return <div className="jenzi-app-nav-empty">
    {nav.status === 'loading' ? <p role="status">{t('Loading apps…')}</p>
      : nav.status === 'unavailable' ? <p><strong>{t(unavailable)}</strong></p> : <p>{t('Open an app first.')}</p>}
    <AppSwitcher nav={nav} />
  </div>;
}

/**
 * Jenzi | <app>. Jenzi is the workshop; the app tab is that app's own things. The icon rail has
 * no room for tabs, so it lists both sets of rows with the app name as the divider.
 */
export function SidebarTabs({ nav, jenzi }: { nav: AppNav; jenzi: ReactNode }) {
  const t = useT();
  const { collapsed } = useSidebar();
  const showApp = !collapsed && nav.tab === 'app';
  const appLabel = t(nav.appLabel);
  const tabs = [
    { id: 'jenzi', label: 'Jenzi', icon: <RemixIcon name="code-s-slash-line" size={15} /> },
    { id: 'app', label: appLabel, icon: <RemixIcon name={nav.status === 'unavailable' ? 'error-warning-line' : 'apps-2-line'} size={15} /> },
  ];
  return <div className="jenzi-app-nav" data-app-status={nav.status} data-app-tab={showApp || undefined} ref={node => {
    // Jini 0.7.8's TabBar does not expose a title or aria-pressed prop for individual buttons.
    const appTab = node?.querySelector<HTMLButtonElement>(':scope > [role="tablist"] > [role="tab"]:last-child');
    if (appTab) appTab.title = nav.status === 'ready' ? appLabel : '';
    node?.querySelectorAll(':scope > [role="tablist"] > [role="tab"]').forEach(button => {
      button.setAttribute('aria-pressed', button.getAttribute('aria-selected') ?? 'false');
    });
  }}>
    {!collapsed && <TabBar tabs={tabs} activeId={nav.tab} ariaLabel={t('Sidebar sections')}
      onChange={(id) => nav.selectTab(id as SidebarTab)} />}
    <div className="jenzi-app-nav-panel" role={collapsed ? undefined : 'tabpanel'}
      aria-label={collapsed ? undefined : showApp ? appLabel : 'Jenzi'}>
      {showApp && <AppPanel nav={nav} />}
      {/* Keep the workshop preference binding and footer mounted across tabs and rail changes. */}
      {jenzi}
      {collapsed && nav.status === 'ready' && <AppSections nav={nav} />}
    </div>
  </div>;
}

/** The page shown for a deep link to an app that does not exist or is in Trash. */
export function AppUnavailable({ title }: { title: string }) {
  const t = useT();
  return <section className="jini-page overview-page">
    <PageHeader title={t(title)} />
    <div className="dash-panel empty-state" role="status">
      <p><strong>{t(unavailable)}</strong></p>
      <p>{t(unavailableHelp)}</p>
      <a className="text-link" href="/apps">{t('All apps')} <RemixIcon name="arrow-right-line" size={16} /></a>
    </div>
  </section>;
}
