import React from 'react';
import lunar from '../../../../../core/stillwave/assets/lunar.js';
import still from '../../../../../core/stillwave/assets/still.js';
import afterglow from '../../../../../core/stillwave/assets/afterglow.js';
import pine from '../../../../../core/stillwave/assets/pine.js';
import imported from '../../../../../core/stillwave/assets/import.js';

const SCENES = { lunar, still, afterglow, pine, import: imported };

export function Artwork({ scene, playing = false, compact = false }) {
  const src = SCENES[scene] ?? imported;
  const classes = ['sw-artwork', playing && 'is-playing', compact && 'is-compact'].filter(Boolean).join(' ');
  return (
    <img
      className={classes}
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
