import React from 'react';
import { Icon } from './Icon.jsx';

export function Sheet({ id, open, title, size = 'tall', actions, onClose, children }) {
  return (
    <div className={`sw-layer${open ? ' is-open' : ''}`} inert={!open} aria-hidden={!open}>
      <div className="sw-backdrop" onClick={onClose} />
      <section className={`sw-sheet sw-sheet-${size}`} data-sheet={id} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
        <span className="sw-grabber" aria-hidden="true" />
        <header className="sw-sheet-head">
          <h2 id={`${id}-title`}>{title}</h2>
          <div className="sw-sheet-actions">
            {actions}
            <button type="button" className="sw-round" aria-label={`Close ${title}`} onClick={onClose}>
              <Icon name="close" size={16} />
            </button>
          </div>
        </header>
        {children}
      </section>
    </div>
  );
}
