// Pure rules for the library sheet, the sleep timer and time labels.

export function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`;
}

export const LIBRARY_TABS = [
  { id: 'all', label: 'All songs' },
  { id: 'favorites', label: 'Favorites' },
  { id: 'imports', label: 'Imports' },
];

export function filterTracks(tracks, { tab, query, favorites }) {
  const needle = query.trim().toLowerCase();
  return tracks.filter(track => {
    if (tab === 'favorites' && !favorites.includes(track.id)) return false;
    if (tab === 'imports' && !track.imported) return false;
    if (!needle) return true;
    return track.title.toLowerCase().includes(needle) || track.artist.toLowerCase().includes(needle);
  });
}

export function emptyLibraryCopy(tab, query) {
  if (query.trim()) return { title: 'No matches', body: `Nothing in your library matches “${query.trim()}”.` };
  if (tab === 'favorites') return { title: 'No favorites yet', body: 'Tap the heart on a song you love.' };
  if (tab === 'imports') return { title: 'No imports yet', body: 'Tap + to add music from your device.' };
  return { title: 'Your library is empty', body: 'Tap + to add music from your device.' };
}

export const SLEEP_OPTIONS = [
  { id: 'off', label: 'Off' },
  { id: '5', label: '5 minutes', minutes: 5 },
  { id: '15', label: '15 minutes', minutes: 15 },
  { id: '30', label: '30 minutes', minutes: 30 },
  { id: '45', label: '45 minutes', minutes: 45 },
  { id: '60', label: '1 hour', minutes: 60 },
  { id: 'end', label: 'End of track' },
];

export const SLEEP_FADE_MS = 10000;

// Volume during the last seconds of a sleep timer, so playback fades out instead of cutting.
export function sleepVolume(remainingMs) {
  return Math.max(0, Math.min(1, remainingMs / SLEEP_FADE_MS));
}

export function sleepLabel(sleep, now) {
  if (sleep.mode === 'end') return 'Stops after this song';
  if (sleep.endsAt) return `Stops in ${formatTime((sleep.endsAt - now) / 1000)}`;
  return null;
}
