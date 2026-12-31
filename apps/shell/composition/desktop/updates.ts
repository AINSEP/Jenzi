import { createAutoUpdateController } from '@jini-ai/desktop-host/shell/auto-update-controller';
import {
  createDesktopUpdater, createUpdateCheckNow, presenceDirPath, updaterSkipReason,
  type CheckableUpdater, type ElectronUpdater,
} from '@jini-ai/desktop-host/electron/updates';
import type { App, IpcMain } from 'electron';
import { createOwnerFrameGuard } from './owner-frame.ts';
import { updateCheckChannel, updateStateChannel } from './update-channels.ts';

type DesktopApp = Pick<App, 'isPackaged' | 'getVersion' | 'getPath' | 'quit'>;
type UpdateHost = {
  app: DesktopApp;
  quitIdle: () => boolean;
  // Only a signed distribution can supply its native updater singleton.
  signedRelease?: { signed: boolean; loadNativeUpdater: () => Promise<ElectronUpdater & CheckableUpdater> };
};

const unsupported = 'not supported in this build';
const automaticUpdates = () => true;
const log = ({ message }: { message: string }) => console.info('[Jenzi]', message);
const describeErrorForLog = () => 'Desktop update failed.';

export function desktopUpdates({ app, quitIdle, signedRelease }: UpdateHost) {
  const skipReason = () => updaterSkipReason({
    environment: {
      isPackaged: app.isPackaged, platform: process.platform, windowsStore: !!process.windowsStore,
      disabledByEnv: false, selftest: false,
    },
    supportedPlatforms: signedRelease?.signed ? ['linux', 'darwin', 'win32'] : [],
    reasons: {
      notPackaged: unsupported, windowsStore: unsupported, unsupportedPlatform: () => unsupported,
      disabled: unsupported, selftest: unsupported,
    },
  });
  const lifecycle = createDesktopUpdater<ElectronUpdater & CheckableUpdater>({ ports: {
    skipReason, automaticUpdates, quitIdle,
    saveAutomaticUpdates: () => {},
    loadNativeUpdater: async () => {
      if (!signedRelease || skipReason() !== null) throw new Error(unsupported);
      return signedRelease.loadNativeUpdater();
    },
    createController: ({ updater, promptUpdateReady }) => createAutoUpdateController({
      updater, promptUpdateReady, platform: process.platform, pid: process.pid, now: Date.now,
      presenceDir: presenceDirPath({ userDataDir: app.getPath('userData'), directoryName: 'update-instances' }),
      quit: () => app.quit(), log, describeErrorForLog,
      explainOthersOpen: () => log({ message: 'Other copies of Jenzi are still open.' }),
    }),
    // Leave restarts to normal quit until a restart action is available.
    promptUpdateReady: async () => false,
    reporter: {
      skipped: ({ reason }) => log({ message: reason }),
      startFailed: () => log({ message: 'Desktop updates could not start.' }),
    },
  } });
  const { checkNow } = createUpdateCheckNow({
    isPackaged: app.isPackaged, currentVersion: () => app.getVersion(), skipReason, automaticUpdates,
    readyVersion: lifecycle.readyVersion, loadUpdater: lifecycle.loadUpdaterForCheck,
    showReadyPrompt: lifecycle.showReadyPrompt, log, describeErrorForLog, describeErrorMessage: describeErrorForLog,
    // The owner receives Jini's outcome directly. A later download failure has no waiting caller.
    copy: {
      notice: () => null, checkFailedDetails: describeErrorForLog,
      downloadFailed: () => ({ type: 'error', message: 'Update download failed.', detail: '' }),
    },
    notify: log,
  });
  return {
    getState: () => ({ reason: skipReason(), readyVersion: lifecycle.readyVersion() }),
    checkNow, start: lifecycle.startInBackground,
    finalQuitHeldForUpdate: lifecycle.finalQuitHeldForUpdate, willQuit: lifecycle.willQuit,
  };
}

export function bindUpdateHost({ ipcMain, updates, ...owner }: Parameters<typeof createOwnerFrameGuard>[0] & {
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
  updates: ReturnType<typeof desktopUpdates>;
}) {
  const { fromOwner } = createOwnerFrameGuard(owner);
  ipcMain.handle(updateCheckChannel, event => {
    if (!fromOwner(event)) throw new Error('Invalid update request.');
    return updates.checkNow();
  });
  try {
    ipcMain.handle(updateStateChannel, event => {
      if (!fromOwner(event)) throw new Error('Invalid update request.');
      return updates.getState();
    });
  } catch (error) {
    ipcMain.removeHandler(updateCheckChannel);
    throw error;
  }
  return () => {
    ipcMain.removeHandler(updateStateChannel);
    ipcMain.removeHandler(updateCheckChannel);
  };
}
