// Audio transport: renders the built-in tracks with the Web Audio API and decodes imports.
import { buildScore } from '../logic/score.js';
import { encodeWav, normalize, peaksFrom } from '../logic/waveform.js';

const SAMPLE_RATE = 22050;
const rendered = new Map();

export function renderTrack(track) {
  if (!rendered.has(track.id)) {
    const job = synthesize(track).catch(error => {
      rendered.delete(track.id);
      throw error;
    });
    rendered.set(track.id, job);
  }
  return rendered.get(track.id);
}

export async function decodeImport(file) {
  const Context = window.AudioContext || window.webkitAudioContext;
  const context = new Context();
  try {
    const buffer = await context.decodeAudioData(await file.arrayBuffer());
    return { url: URL.createObjectURL(file), peaks: peaksFrom(buffer.getChannelData(0)), duration: buffer.duration };
  } finally {
    context.close?.();
  }
}

function impulse(context, seconds, decay) {
  const length = Math.floor(seconds * context.sampleRate);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** decay;
  return buffer;
}

async function synthesize(track) {
  const { recipe, duration } = track;
  const score = buildScore(recipe, duration);
  const context = new OfflineAudioContext(1, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);

  const master = context.createGain();
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(1, 3);
  master.gain.setValueAtTime(1, duration - 6);
  master.gain.linearRampToValueAtTime(0, duration);
  master.connect(context.destination);

  const reverb = context.createConvolver();
  reverb.buffer = impulse(context, 3.2, 2.4);
  const wet = context.createGain();
  wet.gain.value = recipe.reverb;
  reverb.connect(wet).connect(master);

  const bus = context.createGain();
  bus.connect(master);
  bus.connect(reverb);

  addPads(context, bus, recipe, score.pads);
  addMelody(context, bus, score.notes);
  addNoise(context, master, reverb, recipe.noise, score.swells, duration);

  const buffer = await context.startRendering();
  const samples = buffer.getChannelData(0);
  normalize(samples);
  const wav = new Blob([encodeWav(samples, SAMPLE_RATE)], { type: 'audio/wav' });
  return { url: URL.createObjectURL(wav), peaks: peaksFrom(samples), duration };
}

function addPads(context, bus, recipe, pads) {
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = recipe.padCutoff;
  filter.Q.value = 0.4;
  const lfo = context.createOscillator();
  lfo.frequency.value = 0.045;
  const depth = context.createGain();
  depth.gain.value = recipe.padCutoff * 0.35;
  lfo.connect(depth).connect(filter.frequency);
  lfo.start(0);
  filter.connect(bus);

  const level = recipe.padWave === 'sawtooth' ? 0.018 : 0.03;
  for (const pad of pads) {
    const end = pad.start + pad.length;
    const rise = Math.min(2.5, pad.length / 2);
    for (const freq of pad.notes) {
      for (const detune of [-7, 7]) {
        const osc = context.createOscillator();
        osc.type = recipe.padWave;
        osc.frequency.value = freq;
        osc.detune.value = detune;
        const envelope = context.createGain();
        envelope.gain.setValueAtTime(0, pad.start);
        envelope.gain.linearRampToValueAtTime(level, pad.start + rise);
        envelope.gain.setValueAtTime(level, end - rise);
        envelope.gain.linearRampToValueAtTime(0, end);
        osc.connect(envelope).connect(filter);
        osc.start(pad.start);
        osc.stop(end);
      }
    }
  }
}

function addMelody(context, bus, notes) {
  const partials = [[1, 1, 'sine'], [2, 0.18, 'sine'], [3, 0.05, 'triangle']];
  for (const note of notes) {
    const start = Math.max(0, note.start);
    const end = start + note.length;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(note.gain, start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, end);
    envelope.connect(bus);
    for (const [ratio, amount, type] of partials) {
      const osc = context.createOscillator();
      osc.type = type;
      osc.frequency.value = note.freq * ratio;
      const gain = context.createGain();
      gain.gain.value = amount;
      osc.connect(gain).connect(envelope);
      osc.start(start);
      osc.stop(end + 0.05);
    }
  }
}

function addNoise(context, master, reverb, noise, swells, duration) {
  const buffer = context.createBuffer(1, SAMPLE_RATE * 2, SAMPLE_RATE);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = noise.cutoff;
  const gain = context.createGain();
  const low = noise.level * (1 - noise.swell);
  gain.gain.setValueAtTime(low, 0);
  for (const swell of swells) {
    gain.gain.linearRampToValueAtTime(noise.level * swell.peak, Math.min(duration, swell.start + swell.period * 0.45));
    gain.gain.linearRampToValueAtTime(low, Math.min(duration, swell.start + swell.period));
  }
  source.connect(filter).connect(gain);
  gain.connect(master);
  gain.connect(reverb);
  source.start(0);
}
