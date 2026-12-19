// Built-in Stillwave tracks. Each recipe drives the offline synthesizer in api/audioEngine.js,
// so the four instrumentals are original and generated on the device.

export const SCENES = {
  lunar: { deep: '#14303f', glow: '#cfe2ea' },
  still: { deep: '#1d313b', glow: '#e4ecef' },
  afterglow: { deep: '#272c40', glow: '#f3cbb6' },
  pine: { deep: '#18302f', glow: '#d9e3e6' },
  import: { deep: '#18283a', glow: '#c9d7e6' },
};

export const CATALOG = [
  {
    id: 'still-water',
    title: 'Still Water',
    artist: 'Stillwave',
    duration: 158,
    scene: 'still',
    recipe: {
      seed: 1907,
      tempo: 66,
      chordLength: 9,
      chords: [[50, 57, 64, 66], [47, 57, 62, 66], [43, 55, 59, 66], [45, 57, 59, 64]],
      scale: [74, 76, 78, 81, 83, 86, 88],
      density: 0.4,
      padWave: 'triangle',
      padCutoff: 1200,
      reverb: 0.5,
      noise: { level: 0.05, cutoff: 900, swell: 0.35, period: 9 },
    },
  },
  {
    id: 'afterglow',
    title: 'Afterglow',
    artist: 'Stillwave',
    duration: 163,
    scene: 'afterglow',
    recipe: {
      seed: 4410,
      tempo: 78,
      chordLength: 8,
      chords: [[41, 53, 57, 64], [43, 55, 59, 62], [45, 55, 60, 64], [40, 55, 59, 64]],
      scale: [77, 79, 81, 84, 86, 88, 89],
      density: 0.5,
      padWave: 'sawtooth',
      padCutoff: 900,
      reverb: 0.4,
      noise: { level: 0.02, cutoff: 3200, swell: 0.15, period: 12 },
    },
  },
  {
    id: 'pine-island',
    title: 'Pine Island',
    artist: 'Stillwave',
    duration: 159,
    scene: 'pine',
    recipe: {
      seed: 2718,
      tempo: 72,
      chordLength: 10,
      chords: [[45, 52, 59, 60], [41, 53, 57, 64], [48, 55, 60, 64], [43, 55, 60, 62]],
      scale: [69, 72, 74, 76, 79, 81, 84],
      density: 0.42,
      padWave: 'triangle',
      padCutoff: 1400,
      reverb: 0.45,
      noise: { level: 0.045, cutoff: 2200, swell: 0.55, period: 11 },
    },
  },
  {
    id: 'lunar-tide',
    title: 'Lunar Tide',
    artist: 'Stillwave',
    duration: 170,
    scene: 'lunar',
    recipe: {
      seed: 3141,
      tempo: 60,
      chordLength: 10,
      chords: [[40, 52, 59, 66], [36, 55, 59, 64], [43, 55, 62, 66], [42, 54, 57, 62]],
      scale: [76, 79, 81, 83, 86, 88, 91],
      density: 0.36,
      padWave: 'triangle',
      padCutoff: 1100,
      reverb: 0.55,
      noise: { level: 0.09, cutoff: 700, swell: 0.8, period: 8 },
    },
  },
];

export const DEFAULT_TRACK_ID = 'lunar-tide';

export function sceneFor(track) {
  return SCENES[track?.scene] ?? SCENES.import;
}

export function titleFromFile(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return base || 'Untitled';
}
