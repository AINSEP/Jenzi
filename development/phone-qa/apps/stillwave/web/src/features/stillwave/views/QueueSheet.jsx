import React from 'react';
import { Icon } from './Icon.jsx';
import { Sheet } from './Sheet.jsx';
import { NowIndicator, TrackThumb } from './TrackRow.jsx';

function QueueRow({ track, label, children, onPlay }) {
  return (
    <li className="sw-row">
      <button type="button" className="sw-row-main" onClick={onPlay} aria-label={label}>
        <TrackThumb track={track} prefix="queue" />
        <span className="sw-row-text">
          <strong>{track.title}</strong>
          <small>{track.artist}</small>
        </span>
      </button>
      {children}
    </li>
  );
}

export function QueueSheet({ open, current, playing, entries, queuedCount, repeat, actions }) {
  const queued = entries.filter(entry => entry.queued);
  const rest = entries.filter(entry => !entry.queued);
  return (
    <Sheet id="queue" open={open} title="Queue" onClose={actions.close}>
      <div className="sw-scroll">
        <p className="sw-section">Now playing</p>
        <ul className="sw-list">
          <li className="sw-row is-current">
            <div className="sw-row-main">
              <TrackThumb track={current} prefix="queue-now" />
              <span className="sw-row-text"><strong>{current.title}</strong><small>{current.artist}</small></span>
            </div>
            <NowIndicator playing={playing} />
          </li>
        </ul>

        {queued.length > 0 && <>
          <p className="sw-section">
            <span>Next in queue</span>
            <button type="button" className="sw-link" onClick={actions.clear}>Clear{queuedCount > 1 ? ` ${queuedCount}` : ''}</button>
          </p>
          <ul className="sw-list">
            {queued.map(entry => (
              <QueueRow key={`q-${entry.position}`} track={entry.track} label={`Play ${entry.track.title} now`} onPlay={() => actions.play(entry, entry.position)}>
                <button type="button" className="sw-row-more" aria-label={`Remove ${entry.track.title} from queue`} onClick={() => actions.remove(entry.position)}>
                  <Icon name="remove" size={18} />
                </button>
              </QueueRow>
            ))}
          </ul>
        </>}

        <p className="sw-section"><span>{repeat === 'all' ? 'Then, on repeat' : 'Then'}</span></p>
        {rest.length ? (
          <ul className="sw-list">
            {rest.map((entry, i) => (
              <QueueRow key={`c-${i}-${entry.id}`} track={entry.track} label={`Play ${entry.track.title} now`} onPlay={() => actions.play(entry, entry.position)}>
                <span className="sw-row-time">{entry.durationLabel}</span>
              </QueueRow>
            ))}
          </ul>
        ) : (
          <div className="sw-empty">
            <strong>End of queue</strong>
            <span>Add songs from your library with ••• then Play next.</span>
          </div>
        )}
      </div>
    </Sheet>
  );
}
