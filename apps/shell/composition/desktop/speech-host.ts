import { registerNativeSpeechIpc, type TranscriptionPort } from '@jini-ai/voice/desktop';
import type { IpcMain, Session, WebContents } from 'electron';
import { createOwnerFrameGuard } from './owner-frame.ts';

const channelNamespace = 'jenzi:speech';
const messages = {
  senderRefused: 'Only the Jenzi shell can use speech input.',
  invalidRate: 'The sample rate must be a whole number from 8000 to 192000 Hz.',
  invalidSamples: 'Speech input must contain finite PCM samples.',
  missingSenderGuard: 'Speech input has no trusted sender.',
  tooManySamples: ({ maxSamples }: { maxSamples: number }) => `Use at most ${maxSamples} samples per recording.`,
};

/** Bind the published IPC, keeping window and frame identity in the Electron host. */
export function bindSpeechHost({ ipcMain, session, origin, paths, ownerContents, port }: {
  ipcMain: IpcMain; session: Session; origin: string; paths: readonly string[];
  ownerContents: () => WebContents | undefined; port: TranscriptionPort;
}) {
  const { shellUrl, owns, fromOwner } = createOwnerFrameGuard({ ownerContents, origin, paths });
  session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    if (permission !== 'media') return true;
    return owns(contents, details.requestingUrl ?? requestingOrigin) && details.isMainFrame && details.mediaType === 'audio';
  });
  session.setPermissionRequestHandler((contents, permission, allow, details) => {
    if (permission !== 'media') return allow(permission !== 'display-capture');
    const types = 'mediaTypes' in details ? details.mediaTypes : undefined;
    allow(owns(contents, details.requestingUrl) && details.isMainFrame && types?.length === 1 && types[0] === 'audio');
  });

  const unregister = registerNativeSpeechIpc({
    ipcMain: {
      handle: (channel, handler) => ipcMain.handle(channel, (event, ...args) => {
        if (!fromOwner(event)) throw new Error(messages.senderRefused);
        return handler(event, ...args);
      }),
      removeHandler: (channel) => ipcMain.removeHandler(channel),
    },
    isTrustedSender: ({ senderUrl }) => shellUrl(senderUrl),
    host: { channelNamespace, messages }, port,
  });
  return () => {
    unregister();
    session.setPermissionCheckHandler(null);
    session.setPermissionRequestHandler(null);
  };
}
