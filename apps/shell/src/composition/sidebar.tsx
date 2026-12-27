import { Sidebar, useSidebar, type SidebarNavProps } from '@jini-ai/admin/react';
import type { AdminShellLabels, AdminShellSidebarArgs } from '@jini-ai/admin/react/shell';
import { RemixIcon, useT } from '@jini-ai/ui';
import { useExpandRailOnEmptyClick, useJenziSidebarCustomization } from '@jenzi/sidebar-links/react';
import '@jini-ai/ui/sortable/style.css';
import { useOwnerSidebarAgent } from '../app/hooks';
import type { ColorMode } from './slices/appearance';
import { SidebarTabs, type AppNav } from './app-nav';

/** Shared by the top bar toggle and Dashboard action. */
export const assistantIcon = 'sparkling-2-line';
export const navIcons: Readonly<Record<string, string>> = {
  design: 'palette-line', apps: 'apps-2-line', chat: 'chat-3-line', workspace: 'code-box-line', expo: 'smartphone-line',
  dashboard: 'dashboard-line', settings: 'settings-3-line', appearance: 'brush-3-line', secrets: 'key-2-line', trash: 'delete-bin-line',
  observability: 'pulse-line', plugins: 'plug-line', 'agent-plugins': 'box-3-line', skills: 'file-list-3-line', connectors: 'links-line', integrations: 'settings-3-line',
};
/**
 * Use the shared sidebar's active and rail behavior with Jini's RemixIcon renderer. "Soon" rows get
 * the same CSS pill as the App admin rows, so it stays out of the row's accessible name.
 */
function SidebarItems({ groups, customization, railLabels, navId }: Pick<SidebarNavProps, 'groups'> & {
  customization: ReturnType<typeof useJenziSidebarCustomization>;
  railLabels: Pick<AdminShellLabels, 'expandSidebar' | 'collapseSidebar'>;
  navId: string;
}) {
  const t = useT();
  const { railTooltipProps } = useSidebar();
  useExpandRailOnEmptyClick(navId);
  const renderItem: NonNullable<SidebarNavProps['renderItem']> = (item, { active, href }) =>
    <a className={active ? 'cms-item active' : 'cms-item'} href={href}
      aria-current={active ? 'page' : undefined} data-soon={item.soon ? t('Soon') : undefined} {...railTooltipProps(item.label)}>
      <RemixIcon name={navIcons[item.id] ?? 'file-line'} size={16} /><span>{item.label}</span>
    </a>;
  return <Sidebar.CustomizableNav groups={groups} renderItem={renderItem} customization={customization}
    expandLabel={t(railLabels.expandSidebar)} collapseLabel={t(railLabels.collapseSidebar)} />;
}

/** Compose Jini's sidebar slots in the order used by Tovu's admin shell. */
export function ShellSidebar({ sidebarProps, setDrawerOpen, nav, session, appNav, colorMode, railLabels }: AdminShellSidebarArgs & {
  appNav: AppNav; colorMode: ColorMode;
  railLabels: Pick<AdminShellLabels, 'expandSidebar' | 'collapseSidebar'>;
}) {
  const t = useT();
  const customization = useJenziSidebarCustomization(useOwnerSidebarAgent(session.user.id));
  // The rail reads its stored choice once, so a theme that starts with another rail remounts it.
  return <Sidebar key={sidebarProps.railStorageKey} {...sidebarProps}>
    <Sidebar.MobileHeader title={t("Navigation")} onClose={() => setDrawerOpen(false)} />
    <a className="sidebar-brand" href="/">
      <picture>
        {colorMode === 'system' && <source media="(prefers-color-scheme: light)" srcSet="/brand/jenzi-mark-white-64.png" />}
        <img className="brand-mark" alt="" src={colorMode === 'light' ? '/brand/jenzi-mark-white-64.png' : '/brand/jenzi-mark-black-64.png'} />
      </picture>
      <span>Jenzi</span>
    </a>
    <SidebarTabs nav={appNav}
      jenzi={<SidebarItems groups={nav} customization={customization} railLabels={railLabels} navId={sidebarProps.id} />} />
  </Sidebar>;
}
