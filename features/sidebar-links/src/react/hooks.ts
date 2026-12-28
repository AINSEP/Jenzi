import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSidebar } from '@jini-ai/admin/react';
import { createSidebarCustomization, type SidebarAgentOptions, type SidebarPreferencesPort } from '@jini-ai/admin/react/sidebar-customization';
import { useSidebarEmptyClickToggle } from '@jini-ai/admin/shell/hooks/use-sidebar-empty-click-toggle.hooks';
import { useT } from '@jini-ai/ui';
import { useSerialWrites } from '@jini-ai/ui/panel-kit';
import { applySortableCommand, emptySortableOrder, mergeSortableOrder, parseSortableOrder } from '@jini-ai/ui/sortable';
import { SortableGroup, SortableGroups, SortableItem } from '@jini-ai/ui/sortable/react';
import { parseSidebarPreferences, type DesktopSidebarPreferences } from '../index.ts';
import './sidebar-links.css';

const preferenceKey = 'jenzi-sidebar-preferences';
const legacyHiddenKey = 'jenzi-sidebar-hidden';
const preferenceVersion = 1;
const desktopRevisionKey = 'jenzi-desktop-sidebar-revision';

function parseRecord(raw: string | null): unknown {
  try { return raw === null ? undefined : JSON.parse(raw); } catch { return undefined; }
}

function loadLocalPreferences(raw: string | null) {
  if (raw === null) {
    return parseSidebarPreferences({ hiddenItemIds: parseRecord(localStorage.getItem(legacyHiddenKey)) });
  }
  const saved = parseRecord(raw);
  return parseSidebarPreferences(saved && typeof saved === 'object' && 'version' in saved && saved.version === preferenceVersion
    ? saved : undefined);
}

function createWebPreferencePort(): SidebarPreferencesPort {
  let lastRaw: string | null | undefined;
  return {
    async load() {
      lastRaw = localStorage.getItem(preferenceKey);
      return loadLocalPreferences(lastRaw);
    },
    async save(prefs) {
      // A queued write can run before the other tab's storage event reaches this binding.
      if (localStorage.getItem(preferenceKey) !== lastRaw) throw new Error('Sidebar preferences changed in another tab.');
      const raw = JSON.stringify({ version: preferenceVersion, ...prefs });
      localStorage.setItem(preferenceKey, raw);
      lastRaw = raw;
    },
  };
}

// jini-first: glue — migrate Jenzi's local record into its desktop profile once.
function createDesktopPreferencePort(bridge: DesktopSidebarPreferences) {
  let revision = 0;
  const port: SidebarPreferencesPort = {
    async load() {
      let snapshot = await bridge.read();
      if (!snapshot) {
        const raw = localStorage.getItem(preferenceKey);
        const prefs = loadLocalPreferences(raw);
        if (raw === null && localStorage.getItem(legacyHiddenKey) === null) return prefs;
        try {
          await port.save(prefs);
          return prefs;
        } catch (error) {
          // Another view may have migrated first. Load its committed snapshot.
          snapshot = await bridge.read();
          if (!snapshot) throw error;
        }
      }
      revision = snapshot.revision;
      return snapshot.prefs;
    },
    async save(prefs) {
      revision = (await bridge.save(revision, prefs)).revision;
      // The file is authoritative. This only wakes up other desktop views of the same origin.
      try { localStorage.setItem(desktopRevisionKey, String(revision)); } catch { /* Save already committed. */ }
    },
  };
  return { port, hasNewerRevision: (value: string | null) => Number(value) > revision };
}

function createPreferenceBinding() {
  const bridge = window.jenziSidebarPreferences;
  return bridge ? { ...createDesktopPreferencePort(bridge), durable: true }
    : { port: createWebPreferencePort(), durable: false, hasNewerRevision: undefined };
}

const kit = { applySortableCommand, emptySortableOrder, mergeSortableOrder, parseSortableOrder,
  SortableGroup, SortableGroups, SortableItem, useSerialWrites };

export function useJenziSidebarCustomization(agent: SidebarAgentOptions | undefined) {
  const translate = useT();
  const [binding, setBinding] = useState(createPreferenceBinding);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage) return;
      const changed = binding.durable
        ? event.key === desktopRevisionKey && binding.hasNewerRevision?.(event.newValue)
        : event.key === preferenceKey || event.key === null;
      if (changed) setBinding(createPreferenceBinding());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [binding]);

  useEffect(() => {
    // The options open below the sidebar's fold on a short window; `toggle` does not bubble.
    const reveal = ({ target }: Event) => {
      if (target instanceof HTMLDetailsElement && target.open && target.matches('.jini-admin-sidebar-links')) {
        target.scrollIntoView({ block: 'nearest' });
      }
    };
    document.addEventListener('toggle', reveal, true);
    return () => document.removeEventListener('toggle', reveal, true);
  }, []);

  return useMemo(() => createSidebarCustomization({
    // Jini heads the rows without a group "Ungrouped"; in Jenzi they are the main rows.
    port: binding.port, durable: binding.durable, translate: (key, vars) => translate(key === 'Ungrouped' ? 'Main' : key, vars), ...(agent && { agent }),
  }, { kit }),
    [agent, binding, translate]);
}

/** In the icon rail a click on blank sidebar space expands it; expanded, blank clicks do nothing. */
export function useExpandRailOnEmptyClick(navId = 'admin-sidebar') {
  const { collapsed, toggleRail } = useSidebar();
  const expand = useCallback(() => { if (collapsed) toggleRail(); }, [collapsed, toggleRail]);
  useSidebarEmptyClickToggle({ toggleRail: expand }, { navId });
}
