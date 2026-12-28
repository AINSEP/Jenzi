// jini-first: glue — Jenzi's owner profile, sidebar snapshot and revision checks.
import type { IpcMain } from 'electron';
import { join } from 'node:path';
import { parseSidebarPreferences, type SidebarSnapshot } from '@jenzi/sidebar-links';
import { createDurableJsonFile, createNodeDurableJsonPorts } from '@jini-ai/platform/fs/durable-json';
import { createOwnerFrameGuard } from './owner-frame.ts';
import { sidebarPreferencesRead, sidebarPreferencesSave } from './sidebar-preferences-channels.ts';

export function bindSidebarPreferencesHost({ ipcMain, userData, ...owner }: Parameters<typeof createOwnerFrameGuard>[0] & {
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
  userData: string;
}) {
  const { fromOwner } = createOwnerFrameGuard(owner);
  const file = createDurableJsonFile({
    ...createNodeDurableJsonPorts({}),
    filePath: join(userData, 'sidebar-preferences.json'),
    notices: { prefix: 'Sidebar preferences', lockTimeout: () => 'Sidebar preferences are busy.' },
  });
  function read(): SidebarSnapshot | null {
    const result = file.read({});
    if (result.state === 'missing') return null;
    if (result.state === 'ok') {
      const value = result.value as Partial<SidebarSnapshot> | null;
      if (value?.version === 1 && typeof value.revision === 'number' && Number.isSafeInteger(value.revision)
        && value.revision > 0 && value.prefs && typeof value.prefs === 'object') {
        return { version: 1, revision: value.revision, prefs: parseSidebarPreferences(value.prefs) };
      }
    }
    throw new Error('Could not load sidebar preferences.');
  }
  ipcMain.handle(sidebarPreferencesRead, event => {
    if (!fromOwner(event)) throw new Error('Invalid sidebar preferences request.');
    return read();
  });
  ipcMain.handle(sidebarPreferencesSave, (event, revision: unknown, prefs: unknown) => {
    if (!fromOwner(event)) throw new Error('Invalid sidebar preferences request.');
    try {
      return file.withLock({ critical: () => {
        const current = read()?.revision ?? 0;
        if (current !== revision) throw new Error('Sidebar preferences changed in another view.');
        const snapshot: SidebarSnapshot = { version: 1, revision: current + 1, prefs: parseSidebarPreferences(prefs) };
        file.write({ value: snapshot });
        return snapshot;
      } });
    } catch {
      throw new Error('Could not save sidebar preferences.');
    }
  });
  return () => {
    ipcMain.removeHandler(sidebarPreferencesRead);
    ipcMain.removeHandler(sidebarPreferencesSave);
  };
}
