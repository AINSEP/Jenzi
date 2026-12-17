import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { speechSampleLimit, speechSampleRate } from '@jenzi/voice-input';
import { encodeMonoWav, type TranscriptionPort } from '@jini-ai/voice/desktop';
import { buildDefaultTranscriptionPort } from '@jini-ai/voice/macos';

export { speechPath } from '@jenzi/voice-input';
export type { TranscriptionPort };

/** The shell and desktop share the same lazy, on-device recognizer. Never include native output in a client error. */
export function localSpeechPort(dataDir: string, supplied?: TranscriptionPort): TranscriptionPort {
  const native = supplied ?? buildDefaultTranscriptionPort({ platform: process.platform, host: {
    transcriptionMessages: {
      unsupportedPlatform: ({ platform }) => 'unsupported-platform:' + platform,
      unavailable: () => 'On-device speech recognition requires macOS.',
    },
    mac: {
      binaryPath: join(dataDir, '.speech', 'jenzi-speech'), tempFilePrefix: 'jenzi-speech-',
      messages: {
        compilerMissing: 'Swift is required for on-device speech recognition.',
        compilerFailed: () => 'Could not prepare the on-device speech helper.',
        invalidOutput: () => 'Invalid response from the on-device speech helper.',
        cannotTranscribe: () => 'On-device speech recognition is unavailable.',
        recognitionFailed: () => 'Could not recognize this recording on the device.',
      },
    },
  } });
  return {
    async isAvailable() {
      const status = await native.isAvailable();
      // The helper only asks macOS for first-use consent on transcribe. Allow a deliberate hold to reach that prompt.
      return status.reason === 'speech-recognition-not-authorized:not-determined' ? { available: true } : status;
    },
    transcribe: input => native.transcribe(input),
  };
}

const maxPcm = 4 * Math.ceil(speechSampleLimit * Float32Array.BYTES_PER_ELEMENT / 3);
const tooLarge = { status: 413, body: { error: 'Use up to one minute of audio.' } };
const invalid = { status: 400, body: { error: 'Invalid local speech request.' } };
const unavailable = { status: 503, body: { error: 'On-device speech recognition is unavailable.' } };

/** Audio exceeds the generic tool body limit. Bound it here without raising that limit for other requests. */
export async function browserSpeech(request: IncomingMessage, port: TranscriptionPort, active: () => boolean) {
  let input: { action?: unknown; pcm?: unknown } | null;
  try {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      bytes += chunk.length;
      if (bytes > maxPcm + 256) {
        request.resume();
        return tooLarge;
      }
      chunks.push(chunk);
    }
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { return invalid; }
  if (!active()) return unavailable;
  try {
    if (input?.action === 'availability') return { status: 200, body: await port.isAvailable() };
    if (input?.action !== 'transcribe' || typeof input.pcm !== 'string' || !input.pcm) return invalid;
    if (input.pcm.length > maxPcm) return tooLarge;
    const bytes = Buffer.from(input.pcm, 'base64');
    if (bytes.length % 4 || bytes.toString('base64') !== input.pcm) return invalid;
    const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    if (!samples.every(Number.isFinite)) return invalid;
    if (!(await port.isAvailable()).available || !active()) return unavailable;
    const wavBuffer = encodeMonoWav({ samples, sampleRate: speechSampleRate });
    return { status: 200, body: await port.transcribe({ wavBuffer }) };
  } catch {
    // The helper's diagnostics can contain recognized speech. Keep them out of telemetry and HTTP errors.
    return unavailable;
  }
}
