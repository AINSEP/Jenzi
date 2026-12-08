import { Sidebar, useSidebar, type SidebarNavProps } from '@jini-ai/admin/react';
import type { AdminShellLabels, AdminShellSidebarArgs } from '@jini-ai/admin/react/shell';
import { RemixIcon, useT } from '@jini-ai/ui';
import { SidebarLinks, filterNav, useSidebarLinks } from '@jenzi/sidebar-links/react';
import type { ColorMode } from '../shared/appearance';
import { SidebarTabs, type AppNav } from './app-nav';

/** The assistant's one icon: the top bar toggle, the sidebar row and the Dashboard action. */
export const assistantIcon = 'sparkling-2-line';
export const navIcons: Readonly<Record<string, string>> = {
  design: 'palette-line', apps: 'apps-2-line', workspace: 'code-box-line',
  dashboard: 'dashboard-line', 'agent-chat': assistantIcon, settings: 'settings-3-line', appearance: 'brush-3-line', secrets: 'key-2-line', trash: 'delete-bin-line',
  observability: 'pulse-line', plugins: 'plug-line', 'agent-plugins': 'box-3-line', skills: 'file-list-3-line', integrations: 'links-line',
};
/**
 * Use the shared sidebar's active and rail behavior with Jini's RemixIcon renderer. "Soon" rows get
 * the same CSS pill as the App admin rows, so it stays out of the row's accessible name.
 */
function SidebarItems({ groups, openChat }: Pick<SidebarNavProps, 'groups'> & { openChat: () => void }) {
  const t = useT();
  const { railTooltipProps } = useSidebar();
  const renderItem: NonNullable<SidebarNavProps['renderItem']> = (item, { active, href }) =>
    item.id === 'agent-chat' ? <button type="button" className="cms-item cms-chat-action"
      onClick={openChat} {...railTooltipProps(item.label)}>
      <RemixIcon name={navIcons[item.id]} size={16} /><span>{item.label}</span>
    </button> : <a className={active ? 'cms-item active' : 'cms-item'} href={href}
      aria-current={active ? 'page' : undefined} data-soon={item.soon ? t('Soon') : undefined} {...railTooltipProps(item.label)}>
      <RemixIcon name={navIcons[item.id] ?? 'file-line'} size={16} /><span>{item.label}</span>
    </a>;
  return <Sidebar.Nav groups={groups} renderItem={renderItem} />;
}

/** Compose Jini's sidebar slots in the order used by Tovu's admin shell. */
export function ShellSidebar({ sidebarProps, setDrawerOpen, nav, openChat, appNav, colorMode, railLabels }: AdminShellSidebarArgs & {
  openChat: () => void; appNav: AppNav; colorMode: ColorMode;
  railLabels: Pick<AdminShellLabels, 'expandSidebar' | 'collapseSidebar'>;
}) {
  const t = useT();
  const links = useSidebarLinks();
  return <Sidebar {...sidebarProps}>
    <Sidebar.MobileHeader title={t("Navigation")} onClose={() => setDrawerOpen(false)} />
    <a className="sidebar-brand" href="/">
      <picture>
        {colorMode === 'system' && <source media="(prefers-color-scheme: light)" srcSet="/brand/jenzi-mark-white-64.png" />}
        <img className="brand-mark" alt="" src={colorMode === 'light' ? '/brand/jenzi-mark-white-64.png' : '/brand/jenzi-mark-black-64.png'} />
      </picture>
      <span>Jenzi</span>
    </a>
    <SidebarTabs nav={appNav}
      jenzi={<SidebarItems groups={filterNav(nav, links.hidden)} openChat={() => { setDrawerOpen(false); openChat(); }} />} />
    <Sidebar.Footer className="jenzi-sidebar-foot">
      <SidebarLinks groups={nav} links={links} navId={sidebarProps.id} />
      <Sidebar.RailToggle expandLabel={t(railLabels.expandSidebar)} collapseLabel={t(railLabels.collapseSidebar)} />
    </Sidebar.Footer>
  </Sidebar>;
}
