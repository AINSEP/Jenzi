import { exposeNativeSpeechBridge } from '@jini-ai/voice/desktop/preload';

export function exposeOwnerSpeechPreload({ origin, paths }: { origin: string; paths: readonly string[] }) {
  if (process.isMainFrame && location.origin === origin && paths.includes(location.pathname)) {
    exposeNativeSpeechBridge({ channelNamespace: 'jenzi:speech', globalName: 'jenziVoice' });
  }
}
