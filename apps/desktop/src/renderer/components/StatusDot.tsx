import type { ProjectStatus } from '../types';

/**
 * A coloured status indicator. Purely decorative (a `<span>`) unless `onClick` is given, in which
 * case it becomes a real start/stop control (the Projects grid card and a project's own toolbar use
 * it that way; the tab strip's dot is indicator-only). `onClick` stops the click's propagation
 * itself — every current caller nests this inside a larger clickable card/row, and a status toggle
 * must never also trigger that row's own "open this project" behaviour.
 */
export interface StatusDotProps {
  readonly status: ProjectStatus;
  readonly onClick?: () => void;
  readonly disabled?: boolean;
  readonly title?: string;
}

export function StatusDot({ status, onClick, disabled, title }: StatusDotProps) {
  const className = `status-dot status-dot--${status}`;
  if (!onClick) return <span className={className} aria-hidden="true" title={title} />;
  return (
    <button
      type="button"
      className={`${className} status-dot--interactive`}
      onClick={(event) => { event.stopPropagation(); onClick(); }}
      disabled={disabled}
      title={title}
      aria-label={title}
    />
  );
}
