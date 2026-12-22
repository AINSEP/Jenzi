/** Fixed copy for each way a recording can fail. The server sends the code, and the browser shows only this text. */
export const speechFailures = {
  'released-early': 'Nothing was recorded, because the button was released before the microphone opened. Allow the microphone if the browser asks, then hold the button while you speak.',
  'no-speech': 'No speech was heard. Check which microphone the browser uses, then hold the button while you speak.',
  'audio-undecodable': 'This browser could not read its own recording. Try again, or use another browser.',
  'audio-invalid': 'Jenzi could not read that recording. Try recording again.',
  'audio-too-long': 'That recording is too long. Use up to one minute of audio.',
  'recognition-timed-out': 'macOS took too long to recognize that recording. Try a shorter one.',
  'recognition-failed': 'macOS could not recognize that recording. Try recording again.',
  'request-refused': 'Jenzi refused the voice request from this tab. Reload the tab, then try again.',
  'server-unreachable': 'Jenzi did not answer the voice request. Check that Jenzi is still running, then try again.',
} as const;

// Jini's words for a recognizer that cannot run. Jini owns their copy (describeVoiceUnavailability).
const recognizerCodes = ['speech-recognition-not-authorized', 'on-device-recognition-unavailable', 'no-recognizer-for-locale',
  'swiftc-not-found', 'swiftc-failed', 'unsupported-platform'];

export function isSpeechFailure(code: string): code is keyof typeof speechFailures {
  return Object.hasOwn(speechFailures, code);
}

/** Reduce any failure text to a known code. The text can hold recognized speech, so it never passes through. */
export function speechFailureCode(text: string): string {
  if (isSpeechFailure(text)) return text;
  if (text === 'No speech detected') return 'no-speech';
  if (text.startsWith('timed-out-after-')) return 'recognition-timed-out';
  return recognizerCodes.find(code => text.startsWith(code)) ?? 'recognition-failed';
}
