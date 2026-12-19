import React from 'react';
import { Icon } from './Icon.jsx';
import { Sheet } from './Sheet.jsx';

export function SleepSheet({ open, options, selected, label, actions }) {
  return (
    <Sheet id="sleep" open={open} title="Sleep timer" size="short" onClose={actions.close}>
      <p className="sw-sheet-note" aria-live="polite">{label ?? 'Music fades out gently, then stops.'}</p>
      <div className="sw-options" role="radiogroup" aria-label="Stop playing after">
        {options.map(option => (
          <button key={option.id} type="button" role="radio" aria-checked={selected === option.id} className="sw-option" onClick={() => actions.choose(option)}>
            <span>{option.label}</span>
            {selected === option.id && <Icon name="check" size={18} />}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
