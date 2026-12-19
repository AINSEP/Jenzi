import React from 'react';

export function Waveform({ peaks, progress, loading, slider }) {
  return (
    <div
      className={`sw-wave${loading ? ' is-loading' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={slider.max}
      aria-valuenow={slider.now}
      aria-valuetext={slider.text}
      aria-busy={loading}
      onPointerDown={slider.onPointerDown}
      onPointerMove={slider.onPointerMove}
      onPointerUp={slider.onPointerUp}
      onPointerCancel={slider.onPointerUp}
      onKeyDown={slider.onKeyDown}
    >
      {peaks.map((height, i) => (
        <span key={i} className={(i + 0.5) / peaks.length <= progress ? 'is-played' : undefined} style={{ height: `${height * 100}%` }} />
      ))}
      <i className="sw-playhead" style={{ left: `${progress * 100}%` }} />
    </div>
  );
}
