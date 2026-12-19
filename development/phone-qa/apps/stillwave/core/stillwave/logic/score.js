// Pure composition: turns a track recipe into timed pad chords, melody notes and noise swells.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const midiToHz = midi => 440 * 2 ** ((midi - 69) / 12);

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Melody density across the piece: silent intro, an arc through the middle, a thin outro.
export function sectionDensity(t, duration) {
  if (t < 12) return 0;
  if (t > duration - 14) return 0.25;
  const arc = Math.sin((Math.PI * (t - 12)) / Math.max(1, duration - 26));
  return 0.45 + 0.55 * Math.max(0, arc);
}

export function buildScore(recipe, duration) {
  const rand = mulberry32(recipe.seed);
  const overlap = 2.5;

  const pads = [];
  for (let i = 0, t = 0; t < duration; i++, t += recipe.chordLength) {
    pads.push({
      start: t,
      length: Math.min(recipe.chordLength + overlap, duration - t),
      notes: recipe.chords[i % recipe.chords.length].map(midiToHz),
    });
  }

  const notes = [];
  const step = 60 / recipe.tempo;
  let degree = Math.floor(recipe.scale.length / 2);
  for (let t = step; t < duration - 4; t += step) {
    if (rand() > recipe.density * sectionDensity(t, duration)) continue;
    degree = clamp(degree + Math.round((rand() - 0.5) * 4), 0, recipe.scale.length - 1);
    const start = t + (rand() - 0.5) * 0.04;
    const length = 1.6 + rand() * 1.8;
    const gain = 0.08 + rand() * 0.07;
    notes.push({ start, length, gain, freq: midiToHz(recipe.scale[degree]) });
    if (rand() < 0.14 && degree >= 2) {
      notes.push({ start: start + 0.02, length, gain: gain * 0.6, freq: midiToHz(recipe.scale[degree - 2]) });
    }
  }

  const swells = [];
  for (let t = 0; t < duration;) {
    const period = recipe.noise.period * (0.75 + rand() * 0.5);
    swells.push({ start: t, period, peak: 0.6 + rand() * 0.4 });
    t += period;
  }

  return { pads, notes, swells };
}
