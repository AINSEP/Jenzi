import { ChatPane, ConversationList, JiniChatProvider } from '@jini-ai/chat/react';
import { ZANA_CHAT_AGENTS } from '../data/agents';
import type { UseVibecodingWorkbenchResult } from '../data/vibecodingSession';
import { useBaseChat } from './BaseChat.hooks';
import '../styles/chat.css';

/**
 * @file Zana Studio's chat panel — `@jini-ai/chat/react`'s real `<ChatPane>`, wired to match
 * **Tovu's admin dock** (`Tovu/apps/admin/src/components/AssistantDock/AssistantDock.tsx`). The
 * two differ in exactly the way that matters: `AssistantDock` sits in front of a real
 * `@jini-ai/daemon` kernel — a spawned coding-agent CLI, BYOK/Local-CLI execution settings with a
 * persisted ledger, MCP-UI/A2UI tool-result surfaces, attachment uploads, and a live `/api/agents`
 * scan for the runtime picker — none of which Zana Studio has a backend for. What IS ported
 * directly, matching structure and behavior:
 *
 * - `chats` (`./BaseChat.hooks.ts`) is a local-state stand-in for the admin dock's `useChatsSeam`/
 *   `useAssistantChats`: `conversations`/`activeId`/`paneKey`/`initialMessages` plus
 *   `select`/`create`/`remove`/`rename`, backed by `../data/mock.ts`'s `INITIAL_CONVERSATIONS` +
 *   `CONVERSATION_MESSAGES` instead of a real chat-history store.
 * - `agents`/`selection`/`onSelectionChange` mirrors `AssistantDock`'s own Local CLI picker
 *   (`useLocalCliSelection`) — fully controlled, not `initialSelection` (same reason: a value that
 *   might hydrate later needs to flow through on every render, not just at mount). `agents` is now
 *   `../data/agents.ts`'s real `@jini-ai/agent-runtime` catalog (23 real coding-agent identities),
 *   replacing the earlier single fabricated `ZANA_CHAT_AGENT`. What's genuinely narrower than what
 *   this mirrors: `AssistantDock`'s picker also carries per-agent models/reasoning options and a
 *   live install-detection scan (`runtimeAccess`) — real backend facts this app cannot produce, so
 *   they're left off rather than invented; see `../data/agents.ts`'s own doc for the full reasoning.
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
 * - `runtimeAccess`, the BYOK/Local-CLI execution-mode split, MCP-UI/A2UI surface rendering,
 *   attachment uploads, and `agentControl` are deliberately NOT reproduced: each exists to bridge a
 *   real daemon/backend concern Zana Studio has none of. Reproducing their shape without a backend
 *   behind it would be UI theater with no real behavior, which is exactly what porting the
 *   composer's tool catalog onto `vibecoding.runner` above was written to avoid being.
 *
 * `hidden` (from `App.tsx`'s `useAppShell`) toggles this whole panel's visibility without
 * unmounting it — see `App.hooks.ts`'s doc for why (the mock conversation/session must survive a
 * collapse/reopen).
 *
 * `createMockChatTransport` (`../data/chatTransport.ts`) fakes the one seam `ChatPane` needs
 * (`ChatTransport`) so the composer is genuinely interactive — typing, sending, and picking a
 * vibecoding-tool macro all produce a staged reply — without an API key or live model anywhere.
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
    transport, chats, selection, onSelectionChange, discoveryGroups, handleDiscoverySelect,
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
          agents={ZANA_CHAT_AGENTS}
          selection={selection}
          onSelectionChange={onSelectionChange}
          initialMessages={chats.initialMessages}
          header={
            <div className="jini-chat-pane__header">
              <div className="jini-chat-pane__heading">
                <span className="jini-chat-pane__eyebrow">Workspace chat</span>
                <h2 className="jini-chat-pane__title">
                  {chats.conversations.find((c) => c.id === chats.activeId)?.title ?? 'Zana'}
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
          title="Zana"
          placeholder="How can Zana help you today?"
          suggestions={['Add a dark-mode toggle', 'Make the hero section full-bleed']}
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
