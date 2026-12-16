// Thin wrapper over one shared <audio> element, plus the OS media controls.

export function createPlayer() {
  const audio = new Audio();
  audio.preload = 'auto';
  return {
    load(url) {
      if (audio.src !== url) audio.src = url;
    },
    play() {
      return audio.play();
    },
    pause() {
      audio.pause();
    },
    seek(seconds) {
      if (Number.isFinite(seconds)) audio.currentTime = Math.max(0, seconds);
    },
    setVolume(volume) {
      audio.volume = Math.max(0, Math.min(1, volume));
    },
    get time() {
      return audio.currentTime;
    },
    get paused() {
      return audio.paused;
    },
    subscribe(handlers) {
      const entries = Object.entries(handlers);
      entries.forEach(([event, handler]) => audio.addEventListener(event, handler));
      return () => entries.forEach(([event, handler]) => audio.removeEventListener(event, handler));
    },
  };
}

export function syncMediaSession(track, playing, actions) {
  const session = navigator.mediaSession;
  if (!session || !track) return;
  if (typeof MediaMetadata !== 'undefined') {
    session.metadata = new MediaMetadata({ title: track.title, artist: track.artist, album: 'Stillwave' });
  }
  session.playbackState = playing ? 'playing' : 'paused';
  const bind = (action, handler) => {
    try { session.setActionHandler(action, handler); } catch { /* action unsupported */ }
  };
  bind('play', actions.play);
  bind('pause', actions.pause);
  bind('previoustrack', actions.previous);
  bind('nexttrack', actions.next);
}
