import { useCallback, useMemo } from 'react';
import { useSidebar } from '@jini-ai/admin/react';
import { createSidebarCustomization, type SidebarAgentOptions, type SidebarPreferencesPort } from '@jini-ai/admin/react/sidebar-customization';
import { useSidebarEmptyClickToggle } from '@jini-ai/admin/shell/hooks/use-sidebar-empty-click-toggle.hooks';
import { useT } from '@jini-ai/ui';
import { useSerialWrites } from '@jini-ai/ui/panel-kit';
import { applySortableCommand, emptySortableOrder, mergeSortableOrder, parseSortableOrder } from '@jini-ai/ui/sortable';
import { SortableGroup, SortableGroups, SortableItem } from '@jini-ai/ui/sortable/react';
import './sidebar-links.css';

const preferenceKey = 'jenzi-sidebar-preferences';
const legacyHiddenKey = 'jenzi-sidebar-hidden';
const preferenceVersion = 1;

function parseRecord(raw: string | null): unknown {
  try { return raw === null ? undefined : JSON.parse(raw); } catch { return undefined; }
}

function hiddenIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

// The local owner profile and the shell origin together scope this record. Once saved, even an
// empty reset is authoritative. The old hide-only record is only a seed for a missing record.
const preferencePort: SidebarPreferencesPort = {
  async load() {
    const raw = localStorage.getItem(preferenceKey);
    if (raw === null) {
      return { order: emptySortableOrder(), hiddenItemIds: hiddenIds(parseRecord(localStorage.getItem(legacyHiddenKey))) };
    }
    const saved = parseRecord(raw);
    if (saved && typeof saved === 'object' && 'version' in saved && saved.version === preferenceVersion) {
      return {
        order: parseSortableOrder({ stored: 'order' in saved ? saved.order : undefined }),
        hiddenItemIds: hiddenIds('hiddenItemIds' in saved ? saved.hiddenItemIds : undefined),
      };
    }
    return { order: emptySortableOrder(), hiddenItemIds: [] };
  },
  async save(prefs) {
    localStorage.setItem(preferenceKey, JSON.stringify({ version: preferenceVersion, ...prefs }));
  },
};

const kit = { applySortableCommand, emptySortableOrder, mergeSortableOrder, parseSortableOrder,
  SortableGroup, SortableGroups, SortableItem, useSerialWrites };

export function useJenziSidebarCustomization(agent: SidebarAgentOptions | undefined) {
  const translate = useT();
  return useMemo(() => createSidebarCustomization({ port: preferencePort, translate, ...(agent && { agent }) }, { kit }),
    [agent, translate]);
}

/** In the icon rail a click on blank sidebar space expands it; expanded, blank clicks do nothing. */
export function useExpandRailOnEmptyClick(navId = 'admin-sidebar') {
  const { collapsed, toggleRail } = useSidebar();
  const expand = useCallback(() => { if (collapsed) toggleRail(); }, [collapsed, toggleRail]);
  useSidebarEmptyClickToggle({ toggleRail: expand }, { navId });
}
