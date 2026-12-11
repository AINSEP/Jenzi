// Adapted from shadcn/ui New York v4 (MIT). Tailwind class sets are mapped to
// the generated app's CSS tokens so Vite needs no utility framework at runtime.
import type { ComponentProps } from 'react';

export function Button({ className = '', type = 'button', ...props }: ComponentProps<'button'>) {
  return <button data-slot="button" type={type} className={'ui-button ' + className} {...props} />;
}

export function Card({ className = '', ...props }: ComponentProps<'div'>) {
  return <div data-slot="card" className={'ui-card ' + className} {...props} />;
}

export function Input({ className = '', ...props }: ComponentProps<'input'>) {
  return <input data-slot="input" className={'ui-input ' + className} {...props} />;
}
