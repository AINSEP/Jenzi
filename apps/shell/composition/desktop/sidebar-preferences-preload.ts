import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopSidebarPreferences } from '@jenzi/sidebar-links';
import { isOwnerShellUrl } from './owner-frame.ts';
import { sidebarPreferencesRead, sidebarPreferencesSave } from './sidebar-preferences-channels.ts';

export function exposeOwnerSidebarPreferences({ origin, paths }: { origin: string; paths: readonly string[] }) {
  if (!process.isMainFrame || !isOwnerShellUrl(location.href, origin, paths)) return;
  contextBridge.exposeInMainWorld('jenziSidebarPreferences', {
    read: () => ipcRenderer.invoke(sidebarPreferencesRead),
    save: (revision, prefs) => ipcRenderer.invoke(sidebarPreferencesSave, revision, prefs),
  } satisfies DesktopSidebarPreferences);
}
