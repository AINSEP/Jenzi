import { buildScore, mulberry32 } from '../../../../../core/stillwave/logic/score';
import { encodeWav, normalize, peaksFrom } from '../../../../../core/stillwave/logic/waveform';

// Render the shared score in short blocks so gestures can run during preparation.
const rate = 12000;
const tau = Math.PI * 2;
const table = Float32Array.from({ length: 4096 }, (_, i) => Math.sin(tau * i / 4096));
const sin = phase => table[phase & 4095];
const yieldFrame = () => new Promise(resolve => setTimeout(resolve, 0));

export async function renderTrack({ recipe, duration }, cancelled) {
  const { pads, notes, swells } = buildScore(recipe, duration);
  const random = mulberry32(recipe.seed);
  const samples = new Float32Array(rate * duration);
  let last = Date.now();
  async function checkpoint() {
    if (Date.now() - last > 12) {
      await yieldFrame();
      last = Date.now();
    }
    if (cancelled()) throw new Error('Track changed');
  }
  for (const pad of pads) {
    const attack = Math.min(2.5, pad.length / 2);
    for (const [index, frequency] of pad.notes.entries()) {
      const step = frequency * 4096 / rate;
      const overtone = recipe.padWave === 'triangle' ? -0.09 : 0.15;
      const length = Math.floor(pad.length * rate);
      const offset = Math.round(pad.start * rate);
      for (let n = 0; n < length; n++) {
        const t = n / rate;
        const envelope = Math.min(t / attack, 1, (pad.length - t) / attack);
        const phase = n * step;
        samples[offset + n] += envelope * (0.086 - index * 0.009) *
          (sin(phase) + 0.33 * sin(phase * 1.003) + overtone * sin(phase * 3));
        if ((n & 32767) === 32767) await checkpoint();
      }
    }
  }
  for (const note of notes) {
    const offset = Math.floor(note.start * rate);
    const step = note.freq * 4096 / rate;
    const decay = Math.exp(-5 / (rate * note.length));
    let gain = note.gain;
    for (let i = 0; i < rate * note.length; i++) {
      gain *= decay;
      samples[offset + i] += Math.min(1, i / 320, (note.length * rate - i) / 480) *
        gain * (sin(i * step) + 0.17 * sin(i * step * 2));
    }
    await checkpoint();
  }
  let noise = 0;
  const filter = 1 - Math.exp(-tau * recipe.noise.cutoff / rate);
  for (const swell of swells) {
    const offset = Math.floor(swell.start * rate);
    const count = Math.min(Math.floor(swell.period * rate), samples.length - offset);
    for (let i = 0; i < count; i++) {
      const n = offset + i;
      noise += (random() * 2 - 1 - noise) * filter;
      const crest = sin(i * 2048 / count);
      samples[n] += noise * recipe.noise.level * (0.16 + crest * crest * swell.peak * recipe.noise.swell);
      if (n >= 4237) samples[n] += samples[n - 4237] * recipe.reverb * 0.32;
      samples[n] *= Math.min(1, n / rate, (samples.length - n) / (rate * 2));
      if ((i & 32767) === 32767) await checkpoint();
    }
  }
  normalize(samples);
  return { bytes: new Uint8Array(encodeWav(samples, rate)), peaks: peaksFrom(samples) };
}
