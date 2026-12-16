import { CATALOG, DEFAULT_TRACK_ID } from '../../../../../core/stillwave/logic/catalog';
import { advance, contextFor, jumpTo, retreat, REPEAT_CYCLE } from '../../../../../core/stillwave/logic/queue';

export const off = { mode: 'off', endsAt: null };
const context = (tracks, id, shuffle, upNext = []) => ({
  ...contextFor(tracks.map(t => t.id), id, shuffle), upNext,
});

export function initialState() {
  return {
    tracks: CATALOG, currentId: DEFAULT_TRACK_ID, queue: context(CATALOG, DEFAULT_TRACK_ID, false),
    shuffle: false, repeat: 'off', favorites: [], restored: false, sleep: off,
    session: 0, requested: false, sheet: null, notice: '',
  };
}

function select(state, step, requested = true) {
  return { ...state, notice: '', ...step, requested, session: state.session + 1 };
}

export function reduce(s, a) {
  const q = s.queue;
  const pending = upNext => ({ ...s, queue: { ...q, upNext } });
  switch (a.type) {
    case 'restore': {
      const shuffle = a.data?.shuffle === true;
      return { ...s, restored: true, shuffle,
        favorites: Array.isArray(a.data?.favorites) ? a.data.favorites : [],
        repeat: ['off', 'all', 'one'].includes(a.data?.repeat) ? a.data.repeat : 'off',
        queue: context(s.tracks, s.currentId, shuffle, q.upNext) };
    }
    case 'favorite': return { ...s, favorites: s.favorites.includes(a.id)
      ? s.favorites.filter(id => a.id !== id) : [...s.favorites, a.id] };
    case 'shuffle': return { ...s, shuffle: !s.shuffle, queue: context(s.tracks, s.currentId, !s.shuffle, q.upNext) };
    case 'repeat': return { ...s, repeat: REPEAT_CYCLE[s.repeat] };
    case 'import': return { ...s, tracks: [...s.tracks, ...a.tracks],
      queue: { ...q, order: [...q.order, ...a.tracks.map(t => t.id)] } };
    case 'duration': return { ...s, tracks: s.tracks.map(t => t.id === a.id ? { ...t, duration: a.value } : t) };
    case 'enqueue': return { ...pending(a.first ? [a.id, ...q.upNext] : [...q.upNext, a.id]),
      notice: a.first ? 'Playing next' : 'Added to queue' };
    case 'remove': return pending(q.upNext.filter((_, i) => i !== a.index));
    case 'clear': return pending([]);
    case 'play': return select(s, { currentId: a.id, queue: context(s.tracks, a.id, s.shuffle, q.upNext), sheet: null });
    case 'jump': return select(s, { ...jumpTo(q, a.entry, a.entry.position), sheet: null });
    case 'next': return select(s, advance(q, s.repeat === 'one' ? 'all' : s.repeat) ??
      { currentId: q.order[0], queue: { ...q, index: 0 } }, s.requested);
    case 'previous': return select(s, retreat(q, s.repeat) ?? {}, s.requested);
    case 'ended': {
      if (s.sleep.mode === 'end') return select(s, { sleep: off, notice: 'Sleep timer finished. Good night.' }, false);
      if (s.repeat === 'one') return select(s, {});
      const step = advance(q, s.repeat);
      return select(s, step ?? {}, !!step);
    }
    case 'expire': return { ...s, requested: false, sleep: off, notice: 'Sleep timer finished. Good night.' };
    case 'retry': return select(s, {});
    case 'patch': return { ...s, ...a.values };
    default: return s;
  }
}
