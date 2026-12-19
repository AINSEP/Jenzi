import React from 'react';
import { Artwork } from './Artwork.jsx';
import { Icon } from './Icon.jsx';

export function TrackThumb({ track, prefix }) {
  return (
    <span className="sw-thumb">
      <Artwork scene={track.scene} uid={`${prefix}-${track.id}`} compact />
    </span>
  );
}

export function NowIndicator({ playing }) {
  return (
    <span className={`sw-eq${playing ? ' is-playing' : ''}`} role="img" aria-label={playing ? 'Now playing' : 'Paused'}>
      <i /><i /><i />
    </span>
  );
}

export function TrackRow({ track, current, playing, menuOpen, onPlay, onToggleMenu, menu }) {
  return (
    <li className={`sw-row${current ? ' is-current' : ''}`}>
      <button type="button" className="sw-row-main" aria-current={current ? 'true' : undefined} onClick={onPlay}>
        <TrackThumb track={track} prefix="lib" />
        <span className="sw-row-text">
          <strong>{track.title}</strong>
          <small>{track.artist}</small>
        </span>
      </button>
      {current ? <NowIndicator playing={playing} /> : <span className="sw-row-time">{track.durationLabel}</span>}
      {onToggleMenu && (
        <button type="button" className="sw-row-more" aria-expanded={menuOpen} aria-label={`More options for ${track.title}`} onClick={onToggleMenu}>
          <Icon name="more" size={18} />
        </button>
      )}
      {menuOpen && menu}
    </li>
  );
}
