import React from 'react';
import { Icon } from './Icon.jsx';
import { Waveform } from './Waveform.jsx';

export function NowPlaying({ track, favorite, playback, wave, modes, upNextTitle, sleep, hidden, actions }) {
  const repeatLabel = { off: 'Repeat off', all: 'Repeat all', one: 'Repeat one' }[modes.repeat];
  return (
    <section className="sw-player" aria-label="Now playing" inert={hidden}>
      <header className="sw-top">
        <button type="button" className="sw-glass-btn" aria-label="Open library" onClick={actions.openLibrary}>
          <Icon name="library" size={18} />
        </button>
        <div className="sw-top-title">
          <span>Now Playing</span>
          {sleep.label && <small>{sleep.label}</small>}
        </div>
        <button type="button" className={`sw-glass-btn${sleep.active ? ' is-on' : ''}`} title="Sleep timer" aria-label={sleep.active ? `Sleep timer: ${sleep.label}` : 'Sleep timer'} onClick={actions.openSleep}>
          <Icon name="timer" size={18} />
        </button>
      </header>

      <div className="sw-grow" />

      <div className="sw-meta" key={track.id}>
        <div className="sw-meta-text">
          <h1>{track.title}</h1>
          <p>{track.artist}</p>
        </div>
        <button
          type="button"
          className={`sw-heart${favorite ? ' is-on' : ''}`}
          aria-pressed={favorite}
          aria-label={favorite ? `Remove ${track.title} from favorites` : `Add ${track.title} to favorites`}
          onClick={actions.toggleFavorite}
        >
          <Icon name={favorite ? 'heartFill' : 'heart'} size={18} />
        </button>
      </div>

      <Waveform peaks={wave.peaks} progress={wave.progress} loading={wave.loading} slider={wave.slider} />
      <div className="sw-times">
        <span>{playback.elapsed}</span>
        <span>{playback.total}</span>
      </div>

      <div className="sw-controls">
        <button type="button" className={`sw-mode${modes.shuffle ? ' is-on' : ''}`} aria-pressed={modes.shuffle} aria-label="Shuffle" onClick={actions.toggleShuffle}>
          <Icon name="shuffle" size={19} />
        </button>
        <button type="button" className="sw-skip" aria-label="Previous" onClick={actions.previous}>
          <Icon name="previous" size={26} />
        </button>
        <button
          type="button"
          className={`sw-play${playback.loading ? ' is-loading' : ''}`}
          aria-label={playback.playing ? 'Pause' : playback.loading ? 'Preparing song' : 'Play'}
          onClick={actions.togglePlay}
        >
          <Icon name={playback.playing ? 'pause' : 'play'} size={28} />
        </button>
        <button type="button" className="sw-skip" aria-label="Next" onClick={actions.next}>
          <Icon name="next" size={26} />
        </button>
        <button type="button" className={`sw-mode${modes.repeat !== 'off' ? ' is-on' : ''}`} aria-label={repeatLabel} onClick={actions.cycleRepeat}>
          <Icon name="repeat" size={19} />
          {modes.repeat === 'one' && <b className="sw-one" aria-hidden="true">1</b>}
        </button>
      </div>

      <button type="button" className="sw-queue-bar" aria-label={`Queue. Up next: ${upNextTitle}`} onClick={actions.openQueue}>
        <Icon name="queue" size={20} />
        <span className="sw-queue-text">
          <small>Up next</small>
          <strong>{upNextTitle}</strong>
        </span>
        <Icon name="more" size={20} />
      </button>
    </section>
  );
}
