import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CATALOG, DEFAULT_TRACK_ID, sceneFor, titleFromFile } from './logic/catalog.js';
import { REPEAT_CYCLE, advance, contextFor, jumpTo, retreat, upcoming } from './logic/queue.js';
import { LIBRARY_TABS, SLEEP_OPTIONS, emptyLibraryCopy, filterTracks, formatTime, sleepLabel, sleepVolume } from './logic/library.js';
import { BAR_COUNT } from './logic/waveform.js';
import { decodeImport, renderTrack } from './api/audioEngine.js';
import { createPlayer, syncMediaSession } from './api/player.js';
import { loadPrefs, savePrefs } from './state/prefs.js';

type Track = { id: string; title: string; artist: string; duration: number; scene: string; imported?: boolean; recipe?: any };
type Source = { url: string; peaks: number[]; duration: number };
type Queue = { order: string[]; index: number; upNext: string[] };
type Step = { currentId: string; queue: Queue } | null;
type SheetName = 'library' | 'queue' | 'sleep' | null;
type Sleep = { mode: string; endsAt: number | null };

const PLACEHOLDER_PEAKS = Array.from({ length: BAR_COUNT }, (_, i) => 0.18 + 0.1 * Math.abs(Math.sin(i * 0.7)));
const SEEK_STEP = 5;
const SLEEP_OFF: Sleep = { mode: 'off', endsAt: null };
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function useStillwave() {
  const [player] = useState(createPlayer);
  const [prefs] = useState(loadPrefs);
  const [imports, setImports] = useState<Track[]>([]);
  const tracks: Track[] = useMemo(() => [...CATALOG, ...imports], [imports]);
  const [favorites, setFavorites] = useState<string[]>(prefs.favorites);
  const [shuffle, setShuffle] = useState<boolean>(prefs.shuffle);
  const [repeat, setRepeat] = useState<string>(prefs.repeat);
  const [currentId, setCurrentId] = useState(DEFAULT_TRACK_ID);
  const [queue, setQueue] = useState<Queue>(() => ({ ...contextFor(CATALOG.map(t => t.id), DEFAULT_TRACK_ID, prefs.shuffle), upNext: [] }));
  const [sources, setSources] = useState<Record<string, Source>>({});
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [sheet, setSheet] = useState<SheetName>(null);
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [importing, setImporting] = useState(0);
  const [sleep, setSleep] = useState<Sleep>(SLEEP_OFF);
  const [now, setNow] = useState(() => Date.now());
  const [notice, setNotice] = useState<string | null>(null);

  const wantsPlay = useRef(false);
  const scrubbing = useRef(false);
  const sourcesRef = useRef(sources);
  const tracksRef = useRef(tracks);
  const returnFocus = useRef<HTMLElement | null>(null);
  const latest = useRef<any>({});

  const track = tracks.find(t => t.id === currentId) ?? tracks[0];
  const source = sources[track.id];
  const duration = source?.duration ?? track.duration;

  useEffect(() => {
    sourcesRef.current = sources;
    tracksRef.current = tracks;
  });

  // Load (and if needed synthesize) the current song.
  useEffect(() => {
    let cancelled = false;
    const target = tracksRef.current.find(t => t.id === currentId);
    if (!target) return undefined;
    setTime(0);
    const start = (src: Source) => {
      if (cancelled) return;
      player.load(src.url);
      setStatus('ready');
      if (wantsPlay.current) {
        player.play().catch(() => {
          wantsPlay.current = false;
          setNotice('Playback was blocked. Tap play to start.');
        });
      }
    };
    const cached = sourcesRef.current[currentId];
    if (cached) {
      start(cached);
      return () => { cancelled = true; };
    }
    setStatus('loading');
    player.pause();
    renderTrack(target).then(
      (src: Source) => {
        setSources(prev => ({ ...prev, [target.id]: src }));
        start(src);
      },
      () => {
        if (cancelled) return;
        setStatus('error');
        setNotice(`Couldn't prepare ${target.title}. Tap play to try again.`);
      },
    );
    return () => { cancelled = true; };
  }, [currentId, attempt, player]);

  // After the first song is ready, prepare the rest so switching is instant.
  const warmed = useRef(false);
  useEffect(() => {
    if (status !== 'ready' || warmed.current) return;
    warmed.current = true;
    (async () => {
      for (const item of CATALOG) {
        if (sourcesRef.current[item.id]) continue;
        try {
          const src = await renderTrack(item);
          setSources(prev => ({ ...prev, [item.id]: src }));
        } catch { /* rendered on demand when picked */ }
      }
    })();
  }, [status]);

  useEffect(() => player.subscribe({
    play: () => setPlaying(true),
    pause: () => setPlaying(false),
    ended: () => latest.current.onEnded?.(),
    timeupdate: () => { if (!scrubbing.current) setTime(player.time); },
  }), [player]);

  // Smooth playhead while playing, about 10 updates a second.
  useEffect(() => {
    if (!playing) return undefined;
    let frame = 0;
    let last = 0;
    const tick = (stamp: number) => {
      if (stamp - last > 100 && !scrubbing.current) {
        last = stamp;
        setTime(player.time);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, player]);

  const goTo = useCallback((step: Step, autoplay?: boolean) => {
    if (!step) return;
    if (autoplay !== undefined) wantsPlay.current = autoplay;
    setQueue(step.queue);
    if (step.currentId === currentId) {
      player.seek(0);
      setTime(0);
      if (wantsPlay.current && status === 'ready') player.play().catch(() => {});
    } else {
      setCurrentId(step.currentId);
    }
  }, [currentId, player, status]);

  const togglePlay = () => {
    if (status === 'error') {
      wantsPlay.current = true;
      setAttempt(a => a + 1);
      return;
    }
    if (playing) {
      wantsPlay.current = false;
      player.pause();
      return;
    }
    wantsPlay.current = true;
    if (status === 'ready') {
      player.play().catch(() => {
        wantsPlay.current = false;
        setNotice('Playback was blocked. Tap play again.');
      });
    }
  };

  const next = () => {
    goTo(advance(queue, repeat === 'one' ? 'all' : repeat) ?? { currentId: queue.order[0], queue: { ...queue, index: 0 } });
  };

  const previous = () => {
    if (player.time > 3) {
      player.seek(0);
      setTime(0);
      return;
    }
    const step = retreat(queue, repeat);
    if (step) goTo(step);
    else { player.seek(0); setTime(0); }
  };

  const onEnded = () => {
    if (sleep.mode === 'end') {
      wantsPlay.current = false;
      setSleep(SLEEP_OFF);
      setNotice('Sleep timer finished. Good night.');
      player.seek(0);
      setTime(0);
      return;
    }
    if (repeat === 'one') {
      player.seek(0);
      player.play().catch(() => {});
      return;
    }
    const step = advance(queue, repeat);
    if (step) {
      goTo(step, true);
      return;
    }
    wantsPlay.current = false;
    player.seek(0);
    setTime(0);
  };

  useEffect(() => {
    latest.current = { onEnded, togglePlay, next, previous };
  });

  const toggleShuffle = () => {
    const on = !shuffle;
    setShuffle(on);
    setQueue(q => ({ ...contextFor(tracks.map(t => t.id), currentId, on), upNext: q.upNext }));
  };

  const cycleRepeat = () => setRepeat(r => REPEAT_CYCLE[r as keyof typeof REPEAT_CYCLE]);

  const toggleFavorite = (id: string) => {
    setFavorites(list => (list.includes(id) ? list.filter(x => x !== id) : [...list, id]));
  };

  const titleOf = (id: string) => tracks.find(t => t.id === id)?.title ?? 'Song';

  const playTrack = (id: string) => {
    setMenuFor(null);
    setSheet(null);
    wantsPlay.current = true;
    setQueue(q => ({ ...contextFor(tracks.map(t => t.id), id, shuffle), upNext: q.upNext }));
    if (id !== currentId) setCurrentId(id);
    else if (status === 'ready') player.play().catch(() => {});
  };

  const playNext = (id: string) => {
    setQueue(q => ({ ...q, upNext: [id, ...q.upNext] }));
    setMenuFor(null);
    setNotice(`${titleOf(id)} plays next`);
  };

  const addToQueue = (id: string) => {
    setQueue(q => ({ ...q, upNext: [...q.upNext, id] }));
    setMenuFor(null);
    setNotice(`Added ${titleOf(id)} to the queue`);
  };

  const playEntry = (entry: any, position: number) => {
    setSheet(null);
    goTo(jumpTo(queue, entry, position), true);
  };

  const removeQueued = (position: number) => setQueue(q => ({ ...q, upNext: q.upNext.filter((_, i) => i !== position) }));
  const clearQueued = () => setQueue(q => ({ ...q, upNext: [] }));

  const importFiles = async (event: any) => {
    const files: File[] = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    setImporting(files.length);
    setTab('imports');
    setQuery('');
    const added: { track: Track; src: Source }[] = [];
    const failed: string[] = [];
    const stamp = Date.now();
    for (const [i, file] of files.entries()) {
      try {
        const src = await decodeImport(file);
        added.push({
          track: { id: `import-${stamp}-${i}`, title: titleFromFile(file.name), artist: 'On this device', duration: src.duration, scene: 'import', imported: true },
          src,
        });
      } catch {
        failed.push(file.name);
      }
    }
    if (added.length) {
      setSources(prev => ({ ...prev, ...Object.fromEntries(added.map(a => [a.track.id, a.src])) }));
      setImports(prev => [...prev, ...added.map(a => a.track)]);
      setQueue(q => ({ ...q, order: [...q.order, ...added.map(a => a.track.id)] }));
    }
    setImporting(0);
    if (failed.length) {
      setNotice(failed.length === 1 ? `Couldn't read ${failed[0]}. Try MP3, M4A or WAV.` : `Couldn't read ${failed.length} files. Try MP3, M4A or WAV.`);
    } else {
      setNotice(added.length === 1 ? `Added ${added[0].track.title}` : `Added ${added.length} songs`);
    }
  };

  const chooseSleep = (option: any) => {
    player.setVolume(1);
    if (option.id === 'off') setSleep(SLEEP_OFF);
    else if (option.id === 'end') setSleep({ mode: 'end', endsAt: null });
    else {
      const stamp = Date.now();
      setNow(stamp);
      setSleep({ mode: option.id, endsAt: stamp + option.minutes * 60000 });
    }
    setSheet(null);
  };

  // Sleep timer countdown with a 10 second fade.
  useEffect(() => {
    if (!sleep.endsAt) return undefined;
    const endsAt = sleep.endsAt;
    const id = setInterval(() => {
      const stamp = Date.now();
      setNow(stamp);
      const remaining = endsAt - stamp;
      player.setVolume(sleepVolume(remaining));
      if (remaining <= 0) {
        wantsPlay.current = false;
        player.pause();
        player.setVolume(1);
        setSleep(SLEEP_OFF);
        setNotice('Sleep timer finished. Good night.');
      }
    }, 250);
    return () => clearInterval(id);
  }, [sleep.endsAt, player]);

  useEffect(() => {
    if (!notice) return undefined;
    const id = setTimeout(() => setNotice(null), 3200);
    return () => clearTimeout(id);
  }, [notice]);

  useEffect(() => savePrefs({ favorites, shuffle, repeat }), [favorites, shuffle, repeat]);

  useEffect(() => {
    syncMediaSession(track, playing, {
      play: () => { if (!player.paused) return; latest.current.togglePlay(); },
      pause: () => { if (player.paused) return; latest.current.togglePlay(); },
      next: () => latest.current.next(),
      previous: () => latest.current.previous(),
    });
  }, [track, playing, player]);

  // Sheets: move focus in on open, back to the trigger on close, Escape closes.
  const openSheet = (name: SheetName) => {
    returnFocus.current = document.activeElement as HTMLElement;
    setSheet(name);
  };
  const closeSheet = () => {
    setSheet(null);
    setMenuFor(null);
  };

  useEffect(() => {
    if (sheet) {
      const id = setTimeout(() => document.querySelector<HTMLElement>(`[data-sheet="${sheet}"] .sw-round`)?.focus(), 60);
      return () => clearTimeout(id);
    }
    returnFocus.current?.focus?.();
    returnFocus.current = null;
    return undefined;
  }, [sheet]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuFor(open => {
        if (!open) setSheet(null);
        return null;
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Waveform scrubbing.
  const seekTo = (seconds: number) => {
    const target = clamp(seconds, 0, Math.max(0, duration - 0.25));
    player.seek(target);
    setTime(target);
  };
  const ratioFrom = (event: any) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return clamp((event.clientX - rect.left) / rect.width, 0, 1);
  };
  const slider = {
    max: Math.round(duration),
    now: Math.round(time),
    text: `${formatTime(time)} of ${formatTime(duration)}`,
    onPointerDown: (event: any) => {
      if (status !== 'ready') return;
      scrubbing.current = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setTime(ratioFrom(event) * duration);
    },
    onPointerMove: (event: any) => {
      if (scrubbing.current) setTime(ratioFrom(event) * duration);
    },
    onPointerUp: (event: any) => {
      if (!scrubbing.current) return;
      scrubbing.current = false;
      seekTo(event.type === 'pointercancel' ? time : ratioFrom(event) * duration);
    },
    onKeyDown: (event: any) => {
      const steps: Record<string, number> = { ArrowRight: SEEK_STEP, ArrowUp: SEEK_STEP, ArrowLeft: -SEEK_STEP, ArrowDown: -SEEK_STEP };
      if (event.key in steps) seekTo(player.time + steps[event.key]);
      else if (event.key === 'Home') seekTo(0);
      else if (event.key === 'End') seekTo(duration);
      else return;
      event.preventDefault();
    },
  };

  const durationLabel = (item: Track) => formatTime(sources[item.id]?.duration ?? item.duration);
  const entries = upcoming(queue, repeat)
    .map((entry: any, position: number) => {
      const item = tracks.find(t => t.id === entry.id);
      return item ? { ...entry, position, track: item, durationLabel: durationLabel(item) } : null;
    })
    .filter(Boolean);
  const items = filterTracks(tracks, { tab, query, favorites }).map((item: Track) => ({
    ...item,
    durationLabel: durationLabel(item),
    favorite: favorites.includes(item.id),
  }));
  const sleepText = sleepLabel(sleep, now);

  return {
    track,
    scene: sceneFor(track),
    playing,
    notice,
    nowPlaying: {
      track,
      favorite: favorites.includes(track.id),
      playback: { playing, loading: status === 'loading', elapsed: formatTime(time), total: formatTime(duration) },
      wave: { peaks: source?.peaks ?? PLACEHOLDER_PEAKS, progress: duration ? clamp(time / duration, 0, 1) : 0, loading: status !== 'ready', slider },
      modes: { shuffle, repeat },
      upNextTitle: (entries[0] as any)?.track.title ?? 'End of queue',
      sleep: { active: sleep.mode !== 'off', label: sleepText },
      hidden: sheet !== null,
      actions: {
        openLibrary: () => openSheet('library'),
        openSleep: () => openSheet('sleep'),
        openQueue: () => openSheet('queue'),
        toggleFavorite: () => toggleFavorite(track.id),
        togglePlay,
        previous,
        next,
        toggleShuffle,
        cycleRepeat,
      },
    },
    library: {
      open: sheet === 'library',
      items,
      tabs: LIBRARY_TABS,
      tab,
      query,
      menuFor,
      importing,
      empty: emptyLibraryCopy(tab, query),
      currentId: track.id,
      playing,
      actions: {
        close: closeSheet,
        setTab: (id: string) => { setTab(id); setMenuFor(null); },
        setQuery: (event: any) => setQuery(event.target.value),
        toggleMenu: (id: string) => setMenuFor(open => (open === id ? null : id)),
        play: playTrack,
        playNext,
        addToQueue,
        toggleFavorite,
        importFiles,
      },
    },
    queue: {
      open: sheet === 'queue',
      current: track,
      playing,
      entries,
      queuedCount: queue.upNext.length,
      repeat,
      actions: { close: closeSheet, play: playEntry, remove: removeQueued, clear: clearQueued },
    },
    sleep: {
      open: sheet === 'sleep',
      options: SLEEP_OPTIONS,
      selected: sleep.mode,
      label: sleepText,
      actions: { close: closeSheet, choose: chooseSleep },
    },
  };
}
