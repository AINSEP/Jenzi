import type { TranscriptionAvailability, TranscriptionResult, VoiceInputSource } from '@jini-ai/voice';
import { createMediaRecorderVoiceSource } from '@jini-ai/voice/browser';
import { speechDurationMs, speechPath, speechSampleLimit, speechSampleRate } from '../index.ts';

async function request<T>(input: { action: 'availability' } | { action: 'transcribe'; pcm: string }, signal?: AbortSignal): Promise<T> {
  const response = await fetch(speechPath, {
    method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(input), signal,
  });
  if (!response.ok) throw new Error('Local speech recognition failed.');
  return response.json();
}

/** Decode the browser's own recording format without playing the clip or running a second microphone graph. */
async function monoPcm(bytes: Uint8Array, signal: AbortSignal) {
  const decoder = new OfflineAudioContext(1, 1, speechSampleRate);
  const audio = await decoder.decodeAudioData(bytes.slice().buffer);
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

export function browserSpeechSource(): VoiceInputSource {
  const source = (signal: AbortSignal) => createMediaRecorderVoiceSource({
    async transcribe({ bytes }) {
      const pcm = await monoPcm(bytes, signal);
      return request<TranscriptionResult>({ action: 'transcribe', pcm }, signal);
    },
  }, { maxDurationMs: speechDurationMs });
  return {
    async isAvailable() {
      if (window.top !== window || typeof OfflineAudioContext === 'undefined') return { available: false, reason: 'capture-unavailable' };
      const recorder = await source(new AbortController().signal).isAvailable();
      return recorder.available ? request<TranscriptionAvailability>({ action: 'availability' }) : recorder;
    },
    createCapture() {
      const controller = new AbortController();
      const capture = source(controller.signal).createCapture();
      // Jini disposes the capture on tab or thread changes. Abort an outstanding audio POST too.
      return { ...capture, cancel() { controller.abort(); return capture.cancel(); } };
    },
  };
}
