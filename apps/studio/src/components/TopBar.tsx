import { PanelLeft, Pencil } from './icons';
import { PROJECT_TITLE } from '../data/mock';

/**
 * Purely presentational — the chat-panel collapse it triggers is `App.tsx`'s own state
 * (`./App.hooks.ts`'s `useAppShell`), since `TopBar` and the panel it toggles are siblings, not
 * parent/child. No local `useState` here means no `TopBar.hooks.ts` sibling is needed: this
 * codebase's feature-slicing convention only requires a `.hooks.ts` file for a component that
 * actually owns state.
 */
export interface TopBarProps {
  /** Whether the left chat panel is currently collapsed — see `../App.hooks.ts`. */
  readonly chatCollapsed: boolean;
  readonly onToggleChat: () => void;
}

export function TopBar({ chatCollapsed, onToggleChat }: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className={`icon-btn${chatCollapsed ? '' : ' active'}`}
          title={chatCollapsed ? 'Show chat panel' : 'Hide chat panel'}
          aria-pressed={!chatCollapsed}
          onClick={onToggleChat}
        >
          <PanelLeft />
        </button>
        <span className="wordmark">
          zana<span className="dim">.studio</span>
        </span>
      </div>

      <div className="project-title">
        <span>{PROJECT_TITLE}</span>
        <button className="icon-btn" title="Rename project">
          <Pencil />
        </button>
      </div>

      <div />
    </header>
  );
}
