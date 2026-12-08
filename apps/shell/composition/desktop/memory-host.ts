import type { IpcMain } from 'electron';
import type { MemoryReadRequest, ReadMemorySnapshot } from '@jenzi/observability/server';
import { appIdPattern } from '../../src/shared/contracts.ts';
import { createOwnerFrameGuard } from './owner-frame.ts';

import { memoryGetChannel, memoryStopChannel } from './memory-channels.ts';

export function bindMemoryHost({ ipcMain, readSnapshot, stopPhonePreview, ...owner }: Parameters<typeof createOwnerFrameGuard>[0] & {
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
  readSnapshot: ReadMemorySnapshot;
  stopPhonePreview: (appId: string) => Promise<void>;
}) {
  const { fromOwner } = createOwnerFrameGuard(owner);
  const refusal = 'Only the Jenzi shell can access desktop memory controls.';
  ipcMain.handle(memoryGetChannel, (event, input?: MemoryReadRequest) => {
    if (!fromOwner(event)) throw new Error(refusal);
    if (input !== undefined && (!input || typeof input.panelOpen !== 'boolean' || Object.keys(input).length !== 1)) {
      throw new Error('Invalid memory snapshot request.');
    }
    return readSnapshot(input);
  });
  try {
    ipcMain.handle(memoryStopChannel, async (event, appId: unknown) => {
      if (!fromOwner(event)) throw new Error(refusal);
      if (typeof appId !== 'string' || !appIdPattern.test(appId)) throw new Error('Invalid app ID.');
      await stopPhonePreview(appId);
    });
  } catch (error) {
    ipcMain.removeHandler(memoryGetChannel);
    throw error;
  }
  return () => {
    ipcMain.removeHandler(memoryGetChannel);
    ipcMain.removeHandler(memoryStopChannel);
  };
}
