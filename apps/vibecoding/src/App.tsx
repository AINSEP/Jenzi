import { ChatFab } from '@jini-ai/chat/react';
import { TopBar } from './components/TopBar';
import { BaseChat } from './components/BaseChat';
import { Workbench } from './components/Workbench';
import { useVibecodingWorkbench } from './data/vibecodingSession';
import { useAppShell } from './App.hooks';
import { IS_DESKTOP_SHELL } from './desktopShell';

/**
 * `useVibecodingWorkbench()` is called ONCE here, not inside `BaseChat`/`Workbench` individually,
 * so both panels share the exact same `VibecodingSession` — a macro picked in the chat composer
 * and the file viewer/live preview in the workbench are two views over one artifact, not two
 * independent mocks that happen to look similar.
 *
 * `useAppShell()` owns the chat panel's collapse state — shared by `TopBar`'s `PanelLeft` button and
 * `ChatFab` below — and its dragged width. See `./App.hooks.ts`.
 */
export default function App() {
  const vibecoding = useVibecodingWorkbench();
  const {
    chatCollapsed, toggleChat, bodyRef, chatWidthStyle, chatResizing, chatResizerProps,
  } = useAppShell();

  return (
    // `app--desktop` gates the traffic-light inset in `styles/app.css` — see `./desktopShell.ts`
    // for why a URL marker rather than a preload flag decides it, and never in a browser tab.
    <div className={`app${IS_DESKTOP_SHELL ? ' app--desktop' : ''}`}>
      <TopBar chatCollapsed={chatCollapsed} onToggleChat={toggleChat} />
      <div
        ref={bodyRef}
        className={`body${chatCollapsed ? ' body--chat-collapsed' : ''}${chatResizing ? ' body--resizing' : ''}`}
        style={chatWidthStyle}
      >
        <BaseChat vibecoding={vibecoding} hidden={chatCollapsed} />
        {/*
         * The chat/workbench split handle. `role="separator"` with `aria-valuenow`/`min`/`max` and a
         * tab stop is ARIA's window-splitter pattern: arrow keys nudge it, Shift+arrow jumps,
         * Home/End go to the limits — `App.hooks.ts` owns all of that, this file only names the
         * element. `hidden` while the chat is collapsed both drops it from the grid (`app.css`'s
         * `.chat-resizer[hidden]`, mirroring `.chat[hidden]` above it) and takes it out of the tab
         * order, so there is nothing to drag when there is no panel to size.
         *
         * The visible line is a separate 2px child rather than a border on this element: the
         * grabbable target has to be finger/cursor-sized (16px) while the mark stays hairline, and
         * a 16px-wide border is not a thing.
         */}
        <div
          className="chat-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the chat panel"
          tabIndex={0}
          hidden={chatCollapsed}
          {...chatResizerProps}
        >
          <span className="chat-resizer__line" aria-hidden="true" />
        </div>
        <Workbench vibecoding={vibecoding} />
      </div>
      {/*
       * Mirrors Tovu's own `App.tsx` usage of `@jini-ai/chat/react`'s `ChatFab`: a draggable
       * floating button toggling the same chat visibility `TopBar`'s `PanelLeft` button controls
       * (`open` reflects whether the panel is currently shown, `onToggle` is the identical
       * `toggleChat` callback — one piece of state, two entry points). Tovu's dock is an overlay
       * the FAB opens/closes over page content, which is why `AssistantDock`'s own `App.hooks.tsx`
       * also tracks `resolveChatFabClearance` (avoiding the FAB overlapping the open dock); Jenzi's
       * chat panel is inline in the shell grid instead, so there is no overlap to avoid and no
       * clearance math to port. What's left is exactly what a FAB is for: a second, always-
       * reachable way back to the panel once it's been collapsed — most useful at a narrow
       * viewport where `TopBar`'s icon button is further from the thumb or less discoverable.
       */}
      <ChatFab open={!chatCollapsed} onToggle={toggleChat} label="workspace chat" />
    </div>
  );
}
