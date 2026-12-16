import { useEffect, useReducer, useRef, useState } from 'react';
import { useNativeState } from '@expo/ui';
import { AccessibilityInfo, Animated, AppState, Platform, StatusBar, useWindowDimensions } from 'react-native';
import { sceneFor } from '../../../../core/stillwave/logic/catalog';
import { upcoming } from '../../../../core/stillwave/logic/queue';
import { filterTracks, emptyLibraryCopy, formatTime, sleepLabel, sleepVolume, LIBRARY_TABS, SLEEP_OPTIONS } from '../../../../core/stillwave/logic/library';
import { BAR_COUNT } from '../../../../core/stillwave/logic/waveform';
import { prepare, pickSongs, readSettings, writeSettings } from './api/device';
import { initialState, reduce } from './state/player';

type Player = NonNullable<Awaited<ReturnType<typeof prepare>>>;
const clamp = (n: number, limit: number) => Math.min(limit, Math.max(0, n));
const SONG_ERROR = 'Couldn’t open this song';
const reason = (error: any): string => String(error?.message ?? error ?? 'The player reported a playback error.');
// Shown while a song is preparing, and for imports, which have no analysed peaks.
const PLACEHOLDER_PEAKS: number[] = Array.from({ length: BAR_COUNT }, (_, i) => 0.18 + 0.1 * Math.abs(Math.sin(i * 0.7)));

function safeArea({ height }: { height: number }) {
  if (Platform.OS === 'ios') return height >= 812 ? { insetTop: 58, insetBottom: 34 } : { insetTop: 26, insetBottom: 18 };
  return { insetTop: (StatusBar.currentHeight ?? 24) + 8, insetBottom: 34 };
}
// Native Expo UI rows need numeric widths so long titles cannot push controls off screen.
function metrics({ width, height }: { width: number; height: number }) {
  return {
    ...safeArea({ height }), compact: height < 710, titleSize: clamp(width * 0.086, 36),
    contentWidth: Math.min(width, 530) - 44, rowTextWidth: Math.min(width, 600) - 214,
    searchWidth: Math.min(width, 600) - 100,
  };
}

export function useStillwave() {
  const [s, dispatch] = useReducer(reduce, undefined, initialState);
  const patch = (values: object) => dispatch({ type: 'patch', values });
  const command = (type: string) => () => dispatch({ type });
  const track = s.tracks.find((item: any) => item.id === s.currentId)!;
  const [status, setStatus] = useState('loading');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const [peaks, setPeaks] = useState(PLACEHOLDER_PEAKS);
  const [clock, setClock] = useState(Date.now);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('all');
  const [menu, setMenu] = useState('');
  const [busy, setBusy] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(true);
  const [zoom] = useState(() => new Animated.Value(1));
  const player = useRef<Player | null>(null);
  const volume = useRef(1);
  const dragged = useRef<number | null>(null);
  // Kept while the sheet animates closed, so its content does not vanish first.
  const [shownSheet, setShownSheet] = useState('sleep');
  const search = useNativeState('');
  const window = useWindowDimensions();
  const layout = metrics(window);

  useEffect(() => {
    let active = true;
    readSettings().catch(error => {
      patch({ notice: 'Couldn’t load preferences: ' + reason(error) });
      return {};
    }).then(data => {
      if (active) dispatch({ type: 'restore', data });
    });
    AccessibilityInfo.isReduceMotionEnabled().then(flag => { if (active) setReduceMotion(flag); });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => { active = false; sub.remove(); };
  }, []);
  useEffect(() => {
    if (!s.restored) return;
    const { favorites, shuffle, repeat } = s;
    writeSettings({ favorites, shuffle, repeat })
      .catch(error => patch({ notice: 'Couldn’t save preferences: ' + reason(error) }));
  }, [s.restored, s.favorites, s.shuffle, s.repeat]);
  useEffect(() => {
    const animation = Animated.timing(zoom, { toValue: playing && !reduceMotion ? 1.04 : 1,
      duration: reduceMotion ? 0 : 1600, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [playing, reduceMotion, zoom]);
  useEffect(() => {
    if (!s.notice) return;
    AccessibilityInfo.announceForAccessibility(s.notice);
    // A playback error stays on screen until the next action replaces it.
    if (s.notice.startsWith(SONG_ERROR)) return;
    const timer = setTimeout(() => patch({ notice: '' }), 2800);
    return () => clearTimeout(timer);
  }, [s.notice]);

  function failed(error: unknown) {
    player.current?.pause();
    setPlaying(false);
    setStatus('error');
    patch({ requested: false, notice: SONG_ERROR + ': ' + reason(error) });
  }

  useEffect(() => {
    let active = true, ended = false, duration = track.duration;
    setStatus('loading');
    setTime(0);
    setPlaying(false);
    setScrub(null);
    setPeaks(PLACEHOLDER_PEAKS);
    dragged.current = null;
    const update = (event: any) => {
      if (!active || ended) return;
      if (event.error || event.playbackState === 'error') {
        failed(event.error);
        return;
      }
      if (event.didJustFinish) {
        ended = true;
        dispatch({ type: 'ended' });
        return;
      }
      if (event.duration > 0 && !duration) {
        duration = event.duration;
        dispatch({ type: 'duration', id: track.id, value: duration });
      }
      if (Number.isFinite(event.currentTime)) setTime(event.currentTime);
      if (typeof event.playing === 'boolean') setPlaying(event.playing);
    };
    prepare(track, () => !active, update).then(handle => {
      if (!handle) return;
      if (!active) { handle.release(); return; }
      player.current = handle;
      handle.volume(volume.current);
      if (handle.peaks) setPeaks(handle.peaks);
      setStatus('ready');
    }).catch(error => { if (active) failed(error); });
    return () => {
      active = false;
      player.current?.release();
      player.current = null;
    };
  }, [s.session]);

  useEffect(() => {
    if (status !== 'ready' || !player.current) return;
    try {
      if (s.requested) player.current.play();
      else player.current.pause();
    } catch (error) { failed(error); }
  }, [s.requested, status]);

  useEffect(() => {
    const endsAt = s.sleep.endsAt;
    function tick() {
      const now = Date.now();
      if (endsAt) setClock(now);
      const remaining = endsAt ? endsAt - now : Infinity;
      if (remaining <= 0) {
        player.current?.pause();
        dispatch({ type: 'expire' });
      }
      volume.current = remaining <= 0 ? 1 : sleepVolume(remaining);
      player.current?.volume(volume.current);
    }
    tick();
    if (!endsAt) return;
    const timer = setInterval(tick, 250);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') tick(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [s.sleep]);

  function seek(value: number) {
    setScrub(null);
    const handle = player.current;
    if (!handle || !track.duration) return;
    const target = clamp(value, track.duration);
    setTime(target);
    Promise.resolve(handle.seek(target)).catch(error => patch({ notice: 'Couldn’t seek in this track: ' + reason(error) }));
  }
  const shown = scrub ?? time;
  const seekBar = {
    peaks, width: layout.contentWidth, text: formatTime(shown),
    progress: track.duration ? clamp(shown, track.duration) / track.duration : 0,
    disabled: [status !== 'ready', !track.duration].includes(true),
    scrub: (ratio: number) => {
      dragged.current = clamp(ratio, 1) * track.duration;
      setScrub(dragged.current);
    },
    commit: () => {
      const value = dragged.current;
      dragged.current = null;
      if (value !== null) seek(value);
    },
    cancel: () => {
      dragged.current = null;
      setScrub(null);
    },
    nudge: (seconds: number) => seek(shown + seconds),
  };
  function type(value: string) {
    setMenu('');
    setQuery(value);
  }
  function clearSearch() {
    search.value = '';
    type('');
  }

  async function addSongs() {
    if (busy) return;
    setBusy(true);
    try {
      const tracks = await pickSongs();
      if (tracks.length) {
        dispatch({ type: 'import', tracks });
        clearSearch(); setTab('imports');
      }
    } catch (error) { patch({ notice: 'Couldn’t import audio: ' + reason(error) }); }
    finally { setBusy(false); }
  }
  function open(sheet: string | null) {
    setMenu('');
    if (sheet) setShownSheet(sheet);
    patch({ sheet, notice: '' });
  }
  function activate(id: string) {
    setMenu('');
    dispatch({ type: 'play', id });
  }
  function enqueue(id: string, first: boolean) {
    setMenu('');
    dispatch({ type: 'enqueue', id, first });
  }
  function choose(option: any) {
    const now = Date.now();
    setClock(now);
    patch({ sheet: null, sleep: { mode: option.id, endsAt: option.minutes ? now + 60000 * option.minutes : null } });
  }
  const describe = (t: any) => ({ ...t, favorite: s.favorites.includes(t.id),
    length: t.duration ? formatTime(t.duration) : '—' });
  const entries = upcoming(s.queue, s.repeat).map((entry: any, position: number) => ({
    ...entry, position, track: describe(s.tracks.find((t: any) => t.id === entry.id)),
  }));
  const items = filterTracks(s.tracks, { query, tab, favorites: s.favorites }).map(describe);
  const sleepText = sleepLabel(s.sleep, clock);
  return {
    track: describe(track), sheet: s.sheet, notice: s.notice, sleepText, playing, reduceMotion,
    ...layout, zoom, deep: sceneFor(track).deep, shownSheet, search, seekBar,
    status, shuffle: s.shuffle, repeat: s.repeat, queued: entries.filter((e: any) => e.queued),
    remaining: entries.filter((e: any) => !e.queued), nextTitle: entries[0]?.track.title ?? 'End of queue',
    elapsed: formatTime(shown),
    items, tab, query, menu, busy, tabs: LIBRARY_TABS, empty: emptyLibraryCopy(tab, query),
    options: SLEEP_OPTIONS, selected: s.sleep.mode, choose, addSongs, activate, enqueue,
    setTab: (value: string) => { setMenu(''); setTab(value); },
    setQuery: type, clearSearch,
    toggleMenu: (id: string) => setMenu(menu === id ? '' : id),
    favorite: (id: string) => dispatch({ type: 'favorite', id }),
    jump: (entry: any) => dispatch({ type: 'jump', entry }),
    remove: (index: number) => dispatch({ type: 'remove', index }),
    clear: command('clear'), next: command('next'), toggleShuffle: command('shuffle'), cycleRepeat: command('repeat'),
    previous: () => time > 3 ? seek(0) : dispatch({ type: 'previous' }),
    toggle: () => {
      if (status === 'error') dispatch({ type: 'retry' });
      else if (!playing && s.requested && status === 'ready') {
        try { player.current?.play(); } catch (error) { failed(error); }
      } else patch({ requested: !s.requested });
    },
    open, close: () => open(null),
  };
}
