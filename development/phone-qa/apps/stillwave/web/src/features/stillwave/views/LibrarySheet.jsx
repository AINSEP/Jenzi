import React from 'react';
import { Icon } from './Icon.jsx';
import { Sheet } from './Sheet.jsx';
import { TrackRow } from './TrackRow.jsx';

export function LibrarySheet({ open, items, tabs, tab, query, menuFor, importing, empty, currentId, playing, actions }) {
  const addButton = (
    <label className="sw-add" title="Add music from your device">
      <Icon name="plus" size={18} />
      <input className="sr-only" type="file" accept="audio/*" multiple aria-label="Add music from your device" onChange={actions.importFiles} />
    </label>
  );

  return (
    <Sheet id="library" open={open} title="Library" actions={addButton} onClose={actions.close}>
      <label className="sw-search">
        <Icon name="search" size={16} />
        <span className="sr-only">Search songs and artists</span>
        <input type="search" placeholder="Search songs and artists" value={query} onChange={actions.setQuery} />
      </label>

      <div className="sw-tabs" role="tablist" aria-label="Library sections">
        {tabs.map(item => (
          <button key={item.id} type="button" role="tab" className="sw-tab" aria-selected={tab === item.id} onClick={() => actions.setTab(item.id)}>
            {item.label}
          </button>
        ))}
      </div>

      <div className="sw-scroll" role="tabpanel" aria-label={tabs.find(item => item.id === tab)?.label}>
        {importing > 0 && (
          <p className="sw-busy" role="status">Adding {importing === 1 ? '1 song' : `${importing} songs`}…</p>
        )}
        {items.length ? (
          <ul className="sw-list">
            {items.map(track => (
              <TrackRow
                key={track.id}
                track={track}
                current={track.id === currentId}
                playing={playing}
                menuOpen={menuFor === track.id}
                onPlay={() => actions.play(track.id)}
                onToggleMenu={() => actions.toggleMenu(track.id)}
                menu={(
                  <div className="sw-row-menu">
                    <button type="button" className="sw-chip" onClick={() => actions.playNext(track.id)}><Icon name="playNext" size={16} />Play next</button>
                    <button type="button" className="sw-chip" onClick={() => actions.addToQueue(track.id)}><Icon name="addQueue" size={16} />Add to queue</button>
                    <button type="button" className="sw-chip" aria-pressed={track.favorite} onClick={() => actions.toggleFavorite(track.id)}>
                      <Icon name={track.favorite ? 'heartFill' : 'heart'} size={16} />{track.favorite ? 'Favorited' : 'Favorite'}
                    </button>
                  </div>
                )}
              />
            ))}
          </ul>
        ) : importing === 0 && (
          <div className="sw-empty">
            <strong>{empty.title}</strong>
            <span>{empty.body}</span>
          </div>
        )}
      </div>
    </Sheet>
  );
}
