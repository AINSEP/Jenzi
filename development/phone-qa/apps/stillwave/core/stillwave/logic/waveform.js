// Pure helpers for audio sample data.

export const BAR_COUNT = 64;

// Loudness per bar, stretched so quiet ambient passages still read as a shape.
export function peaksFrom(samples, bars = BAR_COUNT) {
  const chunk = Math.max(1, Math.floor(samples.length / bars));
  const levels = [];
  for (let bar = 0; bar < bars; bar++) {
    let sum = 0;
    const from = bar * chunk;
    const to = Math.min(samples.length, from + chunk);
    for (let i = from; i < to; i += 4) sum += samples[i] * samples[i];
    levels.push(Math.sqrt(sum / Math.max(1, (to - from) / 4)));
  }
  const max = Math.max(...levels);
  const min = Math.min(...levels);
  const range = max - min || 1;
  return levels.map(level => 0.16 + 0.84 * Math.sqrt((level - min) / range));
}

export function normalize(samples, ceiling = 0.89) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  if (!peak) return;
  const gain = ceiling / peak;
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;
}

export function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset, value) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  return buffer;
}
