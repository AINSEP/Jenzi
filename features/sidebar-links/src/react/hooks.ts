import { useCallback, useSyncExternalStore } from 'react';
import { useSidebar, type SidebarNavProps } from '@jini-ai/admin/react';
import { useSidebarEmptyClickToggle } from '@jini-ai/admin/shell/hooks/use-sidebar-empty-click-toggle.hooks';

/** In the icon rail a click on blank sidebar space expands it; expanded, blank clicks do nothing. */
export function useExpandRailOnEmptyClick(navId = 'admin-sidebar') {
  const { collapsed, toggleRail } = useSidebar();
  const expand = useCallback(() => { if (collapsed) toggleRail(); }, [collapsed, toggleRail]);
  useSidebarEmptyClickToggle({ toggleRail: expand }, { navId });
}

/**
 * Which sidebar links the owner hid, kept on this browser profile. A hidden page still opens by
 * its address, the top bar or the assistant; only its sidebar row goes away. Same pattern as
 * DoItForMe's "Sidebar links" (AppSidebar.tsx); Jini 0.7.5 has no sidebar-visibility preference.
 */
const storageKey = 'jenzi-sidebar-hidden';
const listeners = new Set<() => void>();
let cached: { raw: string | null; ids: ReadonlySet<string> } = { raw: null, ids: new Set() };

function read(): ReadonlySet<string> {
  let raw: string | null = null;
  try { raw = localStorage.getItem(storageKey); } catch { /* Private mode: nothing hidden. */ }
  if (raw === cached.raw) return cached.ids;
  let ids: string[] = [];
  try { const parsed: unknown = JSON.parse(raw ?? '[]'); if (Array.isArray(parsed)) ids = parsed.filter(id => typeof id === 'string'); } catch { /* Start over. */ }
  cached = { raw, ids: new Set(ids) };
  return cached.ids;
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  const storage = (event: StorageEvent) => { if (event.key === storageKey) listener(); };
  window.addEventListener('storage', storage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', storage); };
}

type Groups = SidebarNavProps['groups'];
/** The sidebar groups without the hidden links; a group with nothing left goes too. */
export const filterNav = (groups: Groups, hidden: ReadonlySet<string>): Groups => hidden.size
  ? groups.map(group => ({ ...group, items: group.items.filter(item => !hidden.has(item.id)) })).filter(group => group.items.length)
  : groups;

export function useSidebarLinks() {
  const hidden = useSyncExternalStore(subscribe, read);
  function setShown(id: string, shown: boolean) {
    const next = new Set(hidden);
    if (shown) next.delete(id); else next.add(id);
    try { localStorage.setItem(storageKey, JSON.stringify([...next])); } catch { /* Applies until reload. */ }
    cached = { raw: null, ids: next };
    for (const listener of listeners) listener();
  }
  return { hidden, setShown };
}
