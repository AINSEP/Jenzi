import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { isSpeechFailure, speechFailureCode, speechFailures, speechSampleLimit, speechSampleRate } from '@jenzi/voice-input';
import { readBoundedBody } from '@jini-ai/http-kit/node-bridge';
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
        // These reach the user as availability reasons, so use the codes Jini has copy for.
        compilerMissing: 'swiftc-not-found',
        compilerFailed: () => 'swiftc-failed',
        invalidOutput: () => 'recognition-failed',
        cannotTranscribe: ({ reason }) => speechFailureCode(reason),
        recognitionFailed: ({ reason }) => speechFailureCode(reason),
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
function failed(status: number, reason: string) {
  const code = speechFailureCode(reason);
  return { status, body: { code, error: isSpeechFailure(code) ? speechFailures[code] : 'On-device speech recognition is unavailable.' } };
}
const tooLarge = failed(413, 'audio-too-long');
const invalid = failed(400, 'audio-invalid');

/** Audio exceeds the generic tool body limit. Bound it here without raising that limit for other requests. */
export async function browserSpeech(request: IncomingMessage, port: TranscriptionPort, active: () => boolean) {
  const result = await readBoundedBody({ incoming: request }, { maxBytes: maxPcm + 256 });
  if (!result.ok) {
    if (result.reason !== 'too-large') return invalid;
    request.resume();
    return tooLarge;
  }
  let input: { action?: unknown; pcm?: unknown } | null;
  try { input = JSON.parse(Buffer.from(result.bytes).toString('utf8')); }
  catch { return invalid; }
  if (!active()) return failed(503, 'recognition-failed');
  try {
    if (input?.action === 'availability') return { status: 200, body: await port.isAvailable() };
    if (input?.action !== 'transcribe' || typeof input.pcm !== 'string' || !input.pcm) return invalid;
    if (input.pcm.length > maxPcm) return tooLarge;
    const bytes = Buffer.from(input.pcm, 'base64');
    if (bytes.length % 4 || bytes.toString('base64') !== input.pcm) return invalid;
    const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    if (!samples.every(Number.isFinite)) return invalid;
    const status = await port.isAvailable();
    if (!status.available || !active()) return failed(503, status.reason ?? 'recognition-failed');
    const wavBuffer = encodeMonoWav({ samples, sampleRate: speechSampleRate });
    return { status: 200, body: await port.transcribe({ wavBuffer }) };
  } catch (error) {
    // The helper's diagnostics can contain recognized speech. Only a known code reaches telemetry and HTTP errors.
    return failed(503, error instanceof Error ? error.message : 'recognition-failed');
  }
}
