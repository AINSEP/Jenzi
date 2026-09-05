import { ChatFab } from '@jini-ai/chat/react';
import { TopBar } from './components/TopBar';
import { BaseChat } from './components/BaseChat';
import { Workbench } from './components/Workbench';
import { useVibecodingWorkbench } from './data/vibecodingSession';
import { useAppShell } from './App.hooks';

/**
 * `useVibecodingWorkbench()` is called ONCE here, not inside `BaseChat`/`Workbench` individually,
 * so both panels share the exact same `VibecodingSession` — a macro picked in the chat composer
 * and the file viewer/live preview in the workbench are two views over one artifact, not two
 * independent mocks that happen to look similar.
 *
 * `useAppShell()` owns the chat panel's collapse state, shared by `TopBar`'s `PanelLeft` button and
 * `ChatFab` below — see `./App.hooks.ts`.
 */
export default function App() {
  const vibecoding = useVibecodingWorkbench();
  const { chatCollapsed, toggleChat } = useAppShell();

  return (
    <div className="app">
      <TopBar chatCollapsed={chatCollapsed} onToggleChat={toggleChat} />
      <div className={`body${chatCollapsed ? ' body--chat-collapsed' : ''}`}>
        <BaseChat vibecoding={vibecoding} hidden={chatCollapsed} />
        <Workbench vibecoding={vibecoding} />
      </div>
      {/*
       * Mirrors Tovu's own `App.tsx` usage of `@jini-ai/chat/react`'s `ChatFab`: a draggable
       * floating button toggling the same chat visibility `TopBar`'s `PanelLeft` button controls
       * (`open` reflects whether the panel is currently shown, `onToggle` is the identical
       * `toggleChat` callback — one piece of state, two entry points). Tovu's dock is an overlay
       * the FAB opens/closes over page content, which is why `AssistantDock`'s own `App.hooks.tsx`
       * also tracks `resolveChatFabClearance` (avoiding the FAB overlapping the open dock); Zana's
       * chat panel is inline in the shell grid instead, so there is no overlap to avoid and no
       * clearance math to port. What's left is exactly what a FAB is for: a second, always-
       * reachable way back to the panel once it's been collapsed — most useful at a narrow
       * viewport where `TopBar`'s icon button is further from the thumb or less discoverable.
       */}
      <ChatFab open={!chatCollapsed} onToggle={toggleChat} label="workspace chat" />
    </div>
  );
}
