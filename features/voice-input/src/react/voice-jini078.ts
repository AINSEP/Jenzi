import { createElement, Fragment } from 'react';
import { PushToTalkMicButton, useComposerVoiceInput } from '@jini-ai/voice/react';
import { useJenziMic, voiceCopy } from './voice-input.hooks.ts';
import '@jini-ai/voice/react/styles.css';

export { useComposerVoiceInput };
// The published 0.7.8 capture/session already cancel and dispose late permission grants.
// Keep the published pointer lifecycle, but never register its optional Space gesture.
const disableSpaceHold = () => {};

function ActiveMicButton({ onTranscript }: { onTranscript: (text: string) => void }) {
  const { source, controller, failure, dismiss } = useJenziMic(onTranscript);
  return createElement(Fragment, null,
    createElement(PushToTalkMicButton, {
      source, onTranscript, ...voiceCopy, usePushToTalkHook: () => controller, useSpaceHoldToTalkHook: disableSpaceHold,
    }),
    failure ? createElement('span', { className: 'voice-failure', role: 'alert' }, failure,
      createElement('button', { type: 'button', onClick: dismiss }, 'Dismiss')) : null);
}

export function JenziMicButton({ onTranscript, active }: { onTranscript: (text: string) => void; active: boolean }) {
  return active ? createElement(ActiveMicButton, { onTranscript }) : null;
}
