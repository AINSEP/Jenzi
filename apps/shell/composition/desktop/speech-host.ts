import { registerNativeSpeechIpc, type TranscriptionPort } from '@jini-ai/voice/desktop';
import { unavailablePort } from '@jini-ai/voice/macos';
import type { IpcMain, Session, WebContents } from 'electron';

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
  ownerContents: () => WebContents | undefined; port?: TranscriptionPort;
}) {
  function shellUrl(candidate: string) {
    const url = URL.parse(candidate);
    return url?.origin === origin && paths.includes(url.pathname);
  }
  function owns(contents: WebContents | null, url: string) {
    return !!contents && contents === ownerContents() && shellUrl(url);
  }
  const speech = port ?? unavailablePort({
    reason: process.platform === 'darwin' ? 'no-voice-source' : `unsupported-platform:${process.platform}`,
    message: () => 'On-device speech recognition is not configured in this Jenzi desktop.',
  });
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
        const frame = event.senderFrame;
        if (!frame || frame !== event.sender.mainFrame || !owns(event.sender, frame.url)) throw new Error(messages.senderRefused);
        return handler(event, ...args);
      }),
      removeHandler: (channel) => ipcMain.removeHandler(channel),
    },
    isTrustedSender: ({ senderUrl }) => shellUrl(senderUrl),
    host: { channelNamespace, messages }, port: speech,
  });
  return () => {
    unregister();
    session.setPermissionCheckHandler(null);
    session.setPermissionRequestHandler(null);
  };
}
