import type { UpdateCheckOutcome } from '@jini-ai/desktop-host/electron/updates';
import { contextBridge, ipcRenderer } from 'electron';
import { isOwnerShellUrl } from './owner-frame.ts';
import { updateCheckChannel, updateStateChannel } from './update-channels.ts';

type UpdateBridge = {
  getState: () => Promise<{ reason: string | null; readyVersion: string | null }>;
  checkNow: () => Promise<UpdateCheckOutcome>;
};

declare global {
  interface Window { jenziUpdates?: UpdateBridge }
}

export function exposeOwnerUpdates({ origin, paths }: { origin: string; paths: readonly string[] }) {
  if (!process.isMainFrame || !isOwnerShellUrl(location.href, origin, paths)) return;
  contextBridge.exposeInMainWorld('jenziUpdates', {
    getState: () => ipcRenderer.invoke(updateStateChannel),
    checkNow: () => ipcRenderer.invoke(updateCheckChannel),
  } satisfies UpdateBridge);
}
