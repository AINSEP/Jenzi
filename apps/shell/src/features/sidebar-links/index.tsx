import { useSidebar, type SidebarNavProps } from '@jini-ai/admin/react';
import { useT } from '@jini-ai/ui';
import { Checkbox } from '@jini-ai/ui-kit/react';
import { useExpandRailOnEmptyClick, type useSidebarLinks } from './hooks';
import './sidebar-links.css';

export { filterNav, useSidebarLinks } from './hooks';

/**
 * "Sidebar links": a checkbox per page, on the footer row beside the rail toggle (DoItForMe's
 * layout). Hidden in the icon rail, where a click on blank space expands the sidebar instead.
 */
export function SidebarLinks({ groups, links, navId }: Pick<SidebarNavProps, 'groups'> & {
  links: ReturnType<typeof useSidebarLinks>; navId?: string;
}) {
  const t = useT();
  const { collapsed } = useSidebar();
  useExpandRailOnEmptyClick(navId);
  if (collapsed) return null;
  return <details className="jenzi-sidebar-links">
    <summary>{t('Sidebar links')}</summary>
    <div className="jenzi-sidebar-link-options">
      {groups.flatMap(group => group.items).map(item => <Checkbox key={item.id} label={item.label}
        checked={!links.hidden.has(item.id)} onCheckedChange={({ checked }) => links.setShown(item.id, checked)} />)}
    </div>
  </details>;
}
