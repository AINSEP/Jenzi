import type { SidebarPreferences } from '@jini-ai/admin/react/sidebar-customization';
import { parseSortableOrder } from '@jini-ai/ui/sortable';

export function parseSidebarPreferences(value: unknown): SidebarPreferences {
  const record = value && typeof value === 'object' ? value : {};
  const hidden = 'hiddenItemIds' in record ? record.hiddenItemIds : undefined;
  return {
    order: parseSortableOrder({ stored: 'order' in record ? record.order : undefined }),
    hiddenItemIds: Array.isArray(hidden) ? hidden.filter((id): id is string => typeof id === 'string') : [],
  };
}

export type SidebarSnapshot = {
  version: 1;
  revision: number;
  prefs: SidebarPreferences;
};

export type DesktopSidebarPreferences = {
  read(): Promise<SidebarSnapshot | null>;
  save(revision: number, prefs: SidebarPreferences): Promise<SidebarSnapshot>;
};

declare global {
  interface Window { jenziSidebarPreferences?: DesktopSidebarPreferences }
}
