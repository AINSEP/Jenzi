// Stored listener preferences: favorites, shuffle and repeat.
const KEY = 'stillwave.prefs.v1';
const DEFAULTS = { favorites: [], shuffle: false, repeat: 'off' };

export function loadPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      favorites: Array.isArray(saved.favorites) ? saved.favorites : DEFAULTS.favorites,
      shuffle: saved.shuffle === true,
      repeat: ['off', 'all', 'one'].includes(saved.repeat) ? saved.repeat : DEFAULTS.repeat,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function savePrefs(prefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch { /* storage full or blocked: keep going without saving */ }
}
