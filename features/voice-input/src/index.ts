/** Same-origin browser recordings use mono Float32 PCM at a fixed speech rate. */
export const speechPath = '/api/speech';
export const speechSampleRate = 16_000;
export const speechDurationMs = 60_000;
export const speechSampleLimit = speechSampleRate * speechDurationMs / 1000;
export * from './failures.ts';
