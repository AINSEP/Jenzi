import React from 'react';
import { Artwork } from './Artwork.jsx';
import { LibrarySheet } from './LibrarySheet.jsx';
import { NowPlaying } from './NowPlaying.jsx';
import { QueueSheet } from './QueueSheet.jsx';
import { SleepSheet } from './SleepSheet.jsx';

export function StillwaveShell({ track, scene, playing, notice, nowPlaying, library, queue, sleep }) {
  return (
    <div className="sw-stage">
      <div className="sw-phone" style={{ '--deep': scene.deep }}>
        <div className={`sw-art${playing ? ' is-playing' : ''}`} key={track.id}>
          <Artwork scene={track.scene} uid={`hero-${track.id}`} playing={playing} />
        </div>
        <div className="sw-shade" aria-hidden="true" />

        <NowPlaying {...nowPlaying} />

        <p className={`sw-toast${notice ? ' is-shown' : ''}`} role="status">{notice}</p>

        <LibrarySheet {...library} />
        <QueueSheet {...queue} />
        <SleepSheet {...sleep} />
      </div>
    </div>
  );
}
