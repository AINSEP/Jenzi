import { createElement, Fragment, type MouseEvent } from 'react';
import { PushToTalkMicButton, useComposerVoiceInput } from '@jini-ai/voice/react';
import { useJenziMic, voiceCopy } from './voice-input.hooks.ts';
import '@jini-ai/voice/react/styles.css';

export { useComposerVoiceInput };
// Jini's button also records while Space is held in this composer. A quick tap still types a space.
function ActiveMicButton({ onTranscript }: { onTranscript: (text: string) => void }) {
  const { source, controller, failure, dismiss } = useJenziMic(onTranscript);
  return createElement(Fragment, null,
    createElement(PushToTalkMicButton, {
      source, onTranscript, ...voiceCopy, usePushToTalkHook: () => controller,
    }),
    failure ? createElement('span', { className: 'voice-failure', role: 'alert' }, failure,
      createElement('button', { type: 'button', onClick: (event: MouseEvent<HTMLButtonElement>) => {
        // The button leaves with the message, so hand focus to the composer first.
        event.currentTarget.closest('.jini-chat-pane')?.querySelector<HTMLTextAreaElement>('textarea.jini-composer-input')?.focus();
        dismiss();
      } }, 'Dismiss')) : null);
}

export function JenziMicButton({ onTranscript, active }: { onTranscript: (text: string) => void; active: boolean }) {
  return active ? createElement(ActiveMicButton, { onTranscript }) : null;
}
