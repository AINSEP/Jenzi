import { Refresh } from './icons';

/**
 * The floating pill toolbar centred at the top of the window. Purely presentational — its one
 * action (`onRefresh`) is owned by `../App.hooks.ts`, and there is no local state to justify a
 * sibling `PillToolbar.hooks.ts` (mirrors `apps/studio/src/components/TopBar.tsx`'s same reasoning).
 *
 * The reference this build is matching (Tovu-Runner) fills this pill with several icon buttons —
 * theme, settings, and more. Zana's contract has no real surface behind any of those yet, so rather
 * than pad this out with buttons that would do nothing, it ships with exactly one: a manual
 * refresh. The app never polls (`App.hooks.ts` subscribes via `window.zana.projects.onChange`), so
 * this is genuinely wired to `projects.list()` — an operator's "ask again now" — not a placeholder.
 */
export interface PillToolbarProps {
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
}

export function PillToolbar({ onRefresh, refreshing }: PillToolbarProps) {
  return (
    <div className="pill-toolbar">
      <span className="pill-toolbar__mark">Zana</span>
      <button
        type="button"
        className={`icon-btn${refreshing ? ' icon-btn--busy' : ''}`}
        title="Refresh projects"
        aria-label="Refresh projects"
        onClick={onRefresh}
        disabled={refreshing}
      >
        <Refresh />
      </button>
    </div>
  );
}
