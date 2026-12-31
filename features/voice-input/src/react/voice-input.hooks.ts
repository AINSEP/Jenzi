import { useMemo, useState } from 'react';
import type { SpeechBridge } from '@jini-ai/voice';
import { createPcmVoiceSource } from '@jini-ai/voice/browser';
import { usePushToTalk } from '@jini-ai/voice/react';
import { isSpeechFailure, speechFailures } from '../index.ts';
import { browserSpeechSource } from './browser-speech.ts';

declare global {
  interface Window { jenziVoice?: SpeechBridge }
}

export const voiceCopy = {
  appName: 'Jenzi',
  describeUnavailable: ({ reason }: { reason: string | undefined }) =>
    reason !== undefined && isSpeechFailure(reason) ? speechFailures[reason] : undefined,
};

/** Jini's push to talk, plus the reason the last hold produced no text. The next hold clears it. */
export function useJenziMic(onTranscript: (text: string) => void) {
  const bridge = window.jenziVoice;
  const [note, setNote] = useState<{ reason?: string; dismissed?: boolean }>({});
  const source = useMemo(() => bridge ? createPcmVoiceSource(bridge) : browserSpeechSource(reason => setNote({ reason })), [bridge]);
  const voice = usePushToTalk({ source, onTranscript }, voiceCopy);
  const { indicator } = voice;
  // Jini's indicator is assertive only while it records or after a failure. Its label is then the reason it knows.
  const failed = indicator.ariaLive === 'assertive' && !indicator.isRecording;
  const reason = note.reason ?? (failed ? indicator.label : undefined);
  return {
    source,
    controller: {
      ...voice,
      indicator: failed && reason ? { ...indicator, label: reason } : indicator,
      // The input names the trigger (Space or pointer), so only its own release ends the hold.
      startHold: (input?: Parameters<typeof voice.startHold>[0]) => { setNote({}); return voice.startHold(input); },
    },
    failure: note.dismissed ? undefined : reason,
    dismiss: () => setNote({ reason, dismissed: true }),
  };
}
