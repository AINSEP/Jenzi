import React from 'react';

const STROKE = {
  library: 'M4 6h10M4 11h10M4 16h6M17 16V5l4 1.5M17 16a2 2 0 1 1-2-2 2 2 0 0 1 2 2',
  timer: 'M9.5 2.5h5M12 2.5v3.7M12 14l3.2-3.2M18 8l1.6-1.6M12 6.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  shuffle: 'M4 7h3c4 0 6 10 10 10h3M4 17h3c1.6 0 2.8-1.6 4-3.6M13 9.6C14.2 8 15.4 7 17 7h3M18 4l3 3-3 3M18 14l3 3-3 3',
  repeat: 'M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3',
  queue: 'M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM20 20l-4.8-4.8',
  check: 'M5 12.5l4.5 4.5L19 7',
  remove: 'M6 12h12',
  playNext: 'M4 7h10M4 12h10M4 17h6M16 14l5 3-5 3z',
  addQueue: 'M4 7h10M4 12h10M4 17h6M18 14v6M15 17h6',
};

const FILL = {
  heartFill: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  play: 'M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  previous: 'M19.5 6.2v11.6L11.4 12zM11.5 6.2v11.6L3.4 12z',
  next: 'M4.5 6.2v11.6l8.1-5.8zM12.5 6.2v11.6l8.1-5.8z',
  more: 'M5 13.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM12 13.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM19 13.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z',
};

export function Icon({ name, size = 20 }) {
  const filled = FILL[name];
  return (
    <svg className="sw-icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      {filled
        ? <path d={filled} fill="currentColor" />
        : <path d={STROKE[name]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}
