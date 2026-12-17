import { createElement, useMemo } from 'react';
import type { SpeechBridge } from '@jini-ai/voice';
import { createPcmVoiceSource } from '@jini-ai/voice/browser';
import { PushToTalkMicButton, useComposerVoiceInput } from '@jini-ai/voice/react';
import { browserSpeechSource } from './browser-speech.ts';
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
  const source = useMemo(() => bridge ? createPcmVoiceSource(bridge) : browserSpeechSource(), [bridge]);
  return active ? createElement(PushToTalkMicButton, {
    source, onTranscript, appName: 'Jenzi', useSpaceHoldToTalkHook: disableSpaceHold,
  }) : null;
}
