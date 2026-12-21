import type { TranscriptionAvailability, TranscriptionResult, VoiceInputSource } from '@jini-ai/voice';
import { createMediaRecorderVoiceSource } from '@jini-ai/voice/browser';
import { describeVoiceUnavailability } from '@jini-ai/voice/react';
import { isSpeechFailure, speechDurationMs, speechFailureCode, speechFailures, speechPath, speechSampleLimit, speechSampleRate } from '../index.ts';

/** Its message is always a code from speechFailureCode, never the server's or the browser's own text. */
class SpeechFailure extends Error {}

function failureCopy(cause: unknown) {
  const code = cause instanceof SpeechFailure ? cause.message : 'recognition-failed';
  return isSpeechFailure(code) ? speechFailures[code] : describeVoiceUnavailability({ reason: code }, { appName: 'Jenzi' });
}

async function refusal(response: Response) {
  if (response.status === 403) return new SpeechFailure('request-refused');
  const body: { code?: unknown } | null = await response.json().catch(() => null);
  return new SpeechFailure(speechFailureCode(String(body?.code)));
}

async function request<T>(input: { action: 'availability' } | { action: 'transcribe'; pcm: string }, signal?: AbortSignal): Promise<T> {
  const response = await fetch(speechPath, {
    method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(input), signal,
  }).catch(() => { throw new SpeechFailure('server-unreachable'); });
  if (!response.ok) throw await refusal(response);
  return response.json();
}

/** Decode the browser's own recording format without playing the clip or running a second microphone graph. */
async function monoPcm(bytes: Uint8Array, signal: AbortSignal) {
  const decoder = new OfflineAudioContext(1, 1, speechSampleRate);
  const audio = await decoder.decodeAudioData(bytes.slice().buffer)
    .catch(() => { throw new SpeechFailure('audio-undecodable'); });
  signal.throwIfAborted();
  // The recorder's last codec frame can straddle the one-minute stop.
  const samples = new Float32Array(Math.min(audio.length, speechSampleLimit));
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const data = audio.getChannelData(channel);
    for (let index = 0; index < samples.length; index++) samples[index] += data[index] / audio.numberOfChannels;
  }
  const raw = new Uint8Array(samples.buffer);
  let binary = '';
  for (let start = 0; start < raw.length; start += 8192) binary += String.fromCharCode(...raw.subarray(start, start + 8192));
  return btoa(binary);
}

/** Jini replaces a transcriber's own error with one general line, so report the specific reason beside it. */
export function browserSpeechSource(report: (reason: string) => void): VoiceInputSource {
  const source = (signal: AbortSignal) => createMediaRecorderVoiceSource({
    async transcribe({ bytes }) {
      try {
        const pcm = await monoPcm(bytes, signal);
        const result = await request<TranscriptionResult>({ action: 'transcribe', pcm }, signal);
        if (!result.text.trim()) report(speechFailures['no-speech']);
        return result;
      } catch (error) {
        // An aborted hold was cancelled or timed out. Jini already words the timeout.
        if (!signal.aborted) report(failureCopy(error));
        throw error;
      }
    },
  }, { maxDurationMs: speechDurationMs });
  return {
    async isAvailable() {
      if (window.top !== window || typeof OfflineAudioContext === 'undefined') return { available: false, reason: 'capture-unavailable' };
      const recorder = await source(new AbortController().signal).isAvailable();
      if (!recorder.available) return recorder;
      return request<TranscriptionAvailability>({ action: 'availability' })
        .catch(error => ({ available: false, reason: error instanceof SpeechFailure ? error.message : 'availability-check-failed' }));
    },
    createCapture() {
      const controller = new AbortController();
      const capture = source(controller.signal).createCapture();
      // Jini disposes the capture on tab or thread changes. Abort an outstanding audio POST too.
      let opening = false;
      return {
        ...capture,
        async start(options) {
          opening = true;
          try { await capture.start(options); }
          finally { opening = false; }
        },
        cancel() {
          // Going to the browser's permission prompt releases the button, and Jini drops that hold without a word.
          if (opening) report(speechFailures['released-early']);
          controller.abort();
          return capture.cancel();
        },
      };
    },
  };
}
