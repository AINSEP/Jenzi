import { PanelLeft } from './icons';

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
          jenzi<span className="dim">.vibecoding</span>
        </span>
      </div>

      {/* Deliberately empty. This slot held a hardcoded "Glassmorphic Landing Page" beside a
          "Rename project" pencil that was wired to nothing — harmless while Vibecoding was a mockup,
          a lie the moment `View vibecoding` began opening it on a real project, since it then named
          someone's actual site after a demo that has nothing to do with it. Vibecoding has no way to
          learn a project's name today: it is pinned to one daemon by `JENZI_SERVER_URL`
          (`apps/server/src/vibecoding-routes.ts`) and the registry that holds names lives in the
          desktop shell, not here. So the slot stays empty until a real source exists — the same
          call `DiffView` makes, and the reason the fake terminal was removed rather than kept. */}
      <div />

      <div />
    </header>
  );
}
