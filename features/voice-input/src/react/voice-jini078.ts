import { createElement, useMemo } from 'react';
import type { SpeechBridge } from '@jini-ai/voice';
import { createPcmVoiceSource } from '@jini-ai/voice/browser';
import { NO_DESKTOP_SHELL_REASON, PushToTalkMicButton, useComposerVoiceInput } from '@jini-ai/voice/react';
import '@jini-ai/voice/react/styles.css';

declare global {
  interface Window { jenziVoice?: SpeechBridge }
}

export { useComposerVoiceInput };
// The published 0.7.8 capture/session already cancel and dispose late permission grants.
// Keep the published pointer lifecycle, but never register its optional Space gesture.
const disableSpaceHold = () => {};

export function JenziMicButton({ onTranscript, active }: { onTranscript: (text: string) => void; active: boolean }) {
  const bridge = window.jenziVoice;
  const source = useMemo(() => bridge ? createPcmVoiceSource(bridge) : {
    isAvailable: async () => ({ available: false as const, reason: NO_DESKTOP_SHELL_REASON }),
    createCapture: () => { throw new Error('Speech input is not available in this window.'); },
  }, [bridge]);
  return active ? createElement(PushToTalkMicButton, {
    source, onTranscript, appName: 'Jenzi', useSpaceHoldToTalkHook: disableSpaceHold,
  }) : null;
}
