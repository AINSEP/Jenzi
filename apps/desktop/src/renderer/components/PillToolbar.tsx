import { Gear, Grid, Refresh } from './icons';

/**
 * The floating pill toolbar centred at the top of the window. Purely presentational — its
 * behaviour (`onRefresh`, `onSelectProjects`) is owned by `../App.hooks.ts`, and there is no local
 * state to justify a sibling `PillToolbar.hooks.ts` (mirrors `apps/vibecoding/src/components/
 * TopBar.tsx`'s same reasoning). Visual shape ported from Tovu-Runner's `TopNav` (`Tovu-Runner/src/
 * renderer/App.tsx`): brand mark + wordmark, a row of icon links, a settings link set apart at the
 * trailing edge.
 *
 * Runner fills its icon row with several section links (Projects, Generation, …), only one of
 * which has anything behind it today. Jenzi has exactly one destination — the projects grid — so
 * the row holds exactly that link plus the one other real action this shell has (`onRefresh`);
 * padding it out with inert section icons the way Runner temporarily did would be the same "button
 * that does nothing" this file already argued against for Settings. `onSelectProjects` mirrors
 * Runner's `runningCount` badge and active/inactive read on its own Projects link: lit while the
 * "All" tab is what's on screen, grey otherwise, badge showing how many sites are actually up.
 */
export interface PillToolbarProps {
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  /** How many supervised sites are currently `running` — shown as a badge on the Projects link,
   *  porting Runner's own `topnav__count` (`TopNav`'s `runningCount`). */
  readonly runningCount: number;
  /** Whether the "All" tab is the one currently on screen — the Projects link's active/inactive
   *  read, same condition Runner's `NavLink` uses (`onFleet && section.id === activeId`). */
  readonly projectsActive: boolean;
  readonly onSelectProjects: () => void;
}

export function PillToolbar({
  onRefresh, refreshing, runningCount, projectsActive, onSelectProjects,
}: PillToolbarProps) {
  return (
    <div className="pill-toolbar">
      <span className="pill-toolbar__brand">
        <span className="pill-toolbar__mark" aria-hidden="true" />
        <span className="pill-toolbar__wordmark">Jenzi</span>
      </span>

      <div className="pill-toolbar__links">
        <button
          type="button"
          className={`pill-toolbar__link${projectsActive ? ' pill-toolbar__link--active' : ''}`}
          aria-current={projectsActive ? 'page' : undefined}
          title="Projects"
          aria-label="Projects"
          onClick={onSelectProjects}
        >
          <Grid />
          {runningCount > 0 && <span className="pill-toolbar__count">{runningCount}</span>}
        </button>
        <button
          type="button"
          className={`pill-toolbar__link${refreshing ? ' pill-toolbar__link--busy' : ''}`}
          title="Refresh projects"
          aria-label="Refresh projects"
          onClick={onRefresh}
          disabled={refreshing}
        >
          <Refresh />
        </button>
      </div>

      <div className="pill-toolbar__tools">
        {/* Real, focusable, hoverable — not the `disabled` attribute — same reasoning as Runner's
            own `SettingsControl`: there is nothing behind this yet, but a dead placeholder button
            is still honest UI, not a lie about a feature that doesn't exist. */}
        <button
          type="button"
          className="pill-toolbar__link pill-toolbar__link--disabled"
          title="Settings"
          aria-label="Settings"
          aria-disabled="true"
          onClick={(event) => event.preventDefault()}
        >
          <Gear />
        </button>
      </div>
    </div>
  );
}
