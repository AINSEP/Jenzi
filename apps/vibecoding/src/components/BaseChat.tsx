import { ChatPane, ConversationList, JiniChatProvider } from '@jini-ai/chat/react';
import type { UseVibecodingWorkbenchResult } from '../data/vibecodingSession';
import { useBaseChat } from './BaseChat.hooks';
import '../styles/chat.css';

/**
 * @file Jenzi Vibecoding's chat panel — `@jini-ai/chat/react`'s real `<ChatPane>`, wired to match
 * **Tovu's admin dock** (`Tovu/apps/admin/src/components/AssistantDock/AssistantDock.tsx`), and as
 * of Stage 3 sitting in front of the same kind of backend: `apps/server`'s `createLocalNodeDaemon`.
 * Sending a message spawns a real coding-agent CLI and streams its real events. What remains
 * un-ported from `AssistantDock` is narrower than it was — BYOK/Local-CLI execution settings with a
 * persisted ledger, MCP-UI/A2UI tool-result surfaces, attachment uploads, and `agentControl` —
 * each of which needs a product surface Jenzi has not built yet, rather than a daemon it lacks.
 * What IS ported directly, matching structure and behavior:
 *
 * - `chats` (`./BaseChat.hooks.ts`'s `useChatHistory`) is a local stand-in for the admin dock's
 *   `useChatsSeam`/`useAssistantChats`: `conversations`/`activeId`/`paneKey`/`initialMessages` plus
 *   `select`/`create`/`remove`/`rename`/`onMessagesChange`, backed by `localStorage` rather than a
 *   server — `../data/mock.ts`'s `INITIAL_CONVERSATIONS`/`CONVERSATION_MESSAGES` are only the
 *   honestly-empty seed for a conversation's first-ever run.
 * - `runtimeAccess`/`selection`/`onSelectionChange` mirrors `AssistantDock`'s own Local CLI picker
 *   (`useLocalCliSelection` + `useRuntimeAccess`) — fully controlled, not `initialSelection` (same
 *   reason: a value that might hydrate later needs to flow through on every render, not just at
 *   mount). `runtimeAccess` hands `<ChatPane>` the three daemon effects it runs its own inventory
 *   from, so install detection, the picker's Rescan button, and daemon-health polling are all real.
 *   Three earlier passes here shipped a single fabricated agent, then a hand-copied 24-entry
 *   catalog with every row asserted `available: true`, then a one-shot mount fetch that could not
 *   see a rescan; all three are gone.
 * - `composerSlots={{ discoveryGroups }}` is the "vibecoding tools" surface — the composer's
 *   grouped "+" menu / "/" autocomplete. `discoveryGroups` is built by `../data/mock.ts`'s
 *   `buildVibecodeDiscoveryGroups(vibecoding.runner)` from the REAL `@jini-ai/vibecoding/react` tool
 *   registry `App.tsx`'s `useVibecodingWorkbench()` constructs, and `handleDiscoverySelect`
 *   (`./BaseChat.hooks.ts`) calls the matching tool through `vibecoding.runner.run(...)` the moment
 *   an item is picked. That is genuinely narrower than `AssistantDock`'s own composer catalog in one
 *   honest way: Tovu's resolves through a spawned coding-agent CLI and an MCP-UI confirmation route
 *   over a live daemon, and this package's `createVibecodingSession`/`createVibecodingToolRunner`
 *   are built specifically for a host with none of that (see `@jini-ai/vibecoding/react`'s
 *   `tools.ts` doc for why); everything downstream of "which tool, with what input" — validation,
 *   the undo-history transaction, the allowlist check — is real.
 * - The BYOK/Local-CLI execution-mode split, MCP-UI/A2UI surface rendering, attachment uploads, and
 *   `agentControl` are deliberately NOT reproduced: each needs a product surface (a credential
 *   ledger, an attachment store, a bound browser session) Jenzi has not built. Reproducing their
 *   shape without one behind it would be UI theater with no real behavior, which is exactly what
 *   porting the composer's tool catalog onto `vibecoding.runner` above was written to avoid being.
 *
 * `hidden` (from `App.tsx`'s `useAppShell`) toggles this whole panel's visibility without
 * unmounting it — see `App.hooks.ts`'s doc for why (the mock conversation/session must survive a
 * collapse/reopen).
 *
 * `createDaemonChatTransport` (`../data/chatTransport.ts`) implements the one seam `ChatPane` needs
 * (`ChatTransport`) against the daemon's real run surface: `POST /api/runs` to start, the SSE event
 * route to stream, cancel to stop. Through Stage 2 this was a canned-script mock, because Vibecoding
 * had no backend; it is not staged any more.
 *
 * `ChatPane` ships its own complete default theme (`CHAT_PANE_STYLES`, injected inline by the
 * component itself) rather than unstyled markup — `../styles/chat.css` reskins it by overriding
 * the `--jini-chat-*` custom properties that theme reads, not by re-implementing layout from
 * scratch; see that file's own header for why that is enough to cover the whole pane, and its
 * "Conversation switcher" section for the one part (`<ConversationList>`) that ships with no
 * default theme at all and needs real rules instead of variable overrides.
 */
export interface BaseChatProps {
  readonly vibecoding: UseVibecodingWorkbenchResult;
  /** Collapses this panel without unmounting it — see this file's own doc and `../App.hooks.ts`. */
  readonly hidden?: boolean;
}

export function BaseChat({ vibecoding, hidden }: BaseChatProps) {
  const {
    transport, chats, runtimeAccess, runContext, selection, onSelectionChange, discoveryGroups,
    handleDiscoverySelect,
  } = useBaseChat(vibecoding.runner);

  return (
    <section className="panel chat" hidden={hidden}>
      <JiniChatProvider transport={transport}>
        <ChatPane
          // Remounts the pane on a conversation switch: `ChatPane` owns its transcript and only
          // reads `initialMessages` at mount, so re-keying is how a different conversation's
          // history gets in without fighting the pane's own live state (same pattern as Tovu's
          // `AssistantDock.tsx`'s `key={chats.paneKey}`).
          key={chats.paneKey}
          transport={transport}
          // Effects, not rows: `<ChatPane>` owns the agent list, the Rescan button, and the
          // daemon-health poll once these are supplied — see `useRuntimeAccess`.
          runtimeAccess={runtimeAccess}
          selection={selection}
          onSelectionChange={onSelectionChange}
          // Carries the picker's model/reasoning halves into each run's `contextRef`.
          runContext={runContext}
          initialMessages={chats.initialMessages}
          // The pane's read side — see `ChatHistory.onMessagesChange`'s own doc in
          // `./BaseChat.hooks.ts` for why this is what makes a turn survive a reload.
          onMessagesChange={chats.onMessagesChange}
          header={
            <div className="jini-chat-pane__header">
              <div className="jini-chat-pane__heading">
                <span className="jini-chat-pane__eyebrow">Workspace chat</span>
                <h2 className="jini-chat-pane__title">
                  {chats.conversations.find((c) => c.id === chats.activeId)?.title ?? 'Jenzi'}
                </h2>
              </div>
              <ConversationList
                conversations={chats.conversations}
                activeConversationId={chats.activeId}
                onSelect={chats.select}
                onCreate={chats.create}
                onDelete={chats.remove}
                onRename={chats.rename}
              />
            </div>
          }
          title="Jenzi"
          placeholder="How can Jenzi help you today?"
          // `suggestions` is deliberately NOT passed, and this absence is the feature — not an
          // oversight to be "restored". `ChatPane` renders the starter-prompt chips above the
          // composer only when it is given some (`suggestions?: readonly string[]`, optional in
          // `@jini-ai/chat/react`'s own `ChatPane` types), so omitting the prop hides the row while
          // leaving the capability fully intact: passing an array here brings it straight back,
          // with no change needed in the chat package. That is the shape this was asked for —
          // default to hidden, keep the ability to show.
          // The "vibecoding tools" catalog — grouped "+"/"/" menu entries a builder can pick
          // instead of hand-typing an instruction. Picking one both inserts its instruction text
          // (so the transcript still reads naturally) AND, for a real vibecoding tool or macro,
          // actually runs it — see this file's header and `useBaseChat`'s own doc.
          composerSlots={{ discoveryGroups, onDiscoverySelect: handleDiscoverySelect }}
        />
      </JiniChatProvider>
    </section>
  );
}
