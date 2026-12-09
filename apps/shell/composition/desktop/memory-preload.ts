import { contextBridge, ipcRenderer } from 'electron';
import type { MemoryReadRequest, MemorySnapshot } from '@jenzi/observability/server';
import { memoryGetChannel, memoryStopChannel } from './memory-channels.ts';
import { isOwnerShellUrl } from './owner-frame.ts';

export type DesktopMemoryBridge = {
  getSnapshot: (request?: MemoryReadRequest) => Promise<MemorySnapshot>;
  stopPhonePreview: (appId: string) => Promise<void>;
};

declare global {
  interface Window { jenziMemory?: DesktopMemoryBridge }
}

export function exposeOwnerMemoryPreload({ origin, paths }: { origin: string; paths: readonly string[] }) {
  if (!process.isMainFrame || !isOwnerShellUrl(location.href, origin, paths)) return;
  contextBridge.exposeInMainWorld('jenziMemory', {
    getSnapshot: (request?: MemoryReadRequest) => ipcRenderer.invoke(memoryGetChannel, request),
    stopPhonePreview: (appId: string) => ipcRenderer.invoke(memoryStopChannel, appId),
  } satisfies DesktopMemoryBridge);
}
