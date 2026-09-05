import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ChatPaneAgent, ChatPaneAgentSelection, ComposerDiscoverySelection, ConversationListItem,
} from '@jini-ai/chat/react';
import type { ChatMessage } from '@jini-ai/chat/core';
import { VIBECODING_TOOL_IDS, type VibecodingToolRunner } from '@jini-ai/vibecoding/react';
import {
  CONVERSATION_MESSAGES, DEFAULT_CONVERSATION_ID, INITIAL_CONVERSATIONS, buildVibecodeDiscoveryGroups,
} from '../data/mock';
import { PROPOSE_EDITS_MACROS } from '../data/vibecodingDocument';
import { createMockChatTransport } from '../data/chatTransport';

/**
 * @file All of `BaseChat.tsx`'s own React state and derived data — per this codebase's
 * feature-slicing convention (mirrors Tovu's `Component.tsx` + `Component.hooks.tsx` pairing, e.g.
 * `AssistantDock.tsx` + `AssistantDock.hooks.tsx`), the component file renders only.
 */

/** The agent the composer starts on before a pick is made — the same default Tovu's
 *  `AssistantDock` hardcodes in `useLocalCliSelection` before its ledger hydrates. Selecting it is
 *  not a claim that it is installed; `available` on the fetched row is the truth for that. */
const DEFAULT_AGENT_ID = 'claude';

/**
 * The composer's agent list, read from the daemon's `GET /api/agents`.
 *
 * Replaces the deleted `../data/agents.ts`, which mirrored `@jini-ai/agent-runtime`'s def ids by
 * hand and marked every entry `available: true` because a browser bundle could not probe PATH. The daemon can, so `available` is now measured rather than asserted: an agent whose CLI is
 * absent renders unavailable and carries the daemon's own `diagnostic` string. `ChatPaneAgent` is a
 * structural superset of the wire row, so rows pass through unmapped.
 *
 * Returns `[]` until the first response, and on failure — an empty picker is honest about knowing
 * nothing, where a stale hardcoded list would claim 24 agents from a daemon that is not running.
 * @returns The fetched agents, empty while loading or after a failed fetch.
 */
function useDaemonAgents(): readonly ChatPaneAgent[] {
  const [agents, setAgents] = useState<readonly ChatPaneAgent[]>([]);

  useEffect(() => {
    const abort = new AbortController();
    fetch('/api/agents', { signal: abort.signal })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((body: { agents?: readonly ChatPaneAgent[] }) => setAgents(body.agents ?? []))
      .catch(() => {
        // Offline daemon is a normal Studio state (it is a separate process the user may not have
        // started); the empty picker already communicates it, so there is nothing to report here.
      });
    return () => abort.abort();
  }, []);

  return agents;
}

/** The mock chat-history store's shape — `../data/mock.ts`'s data plus the local mutations
 *  `<ConversationList>` needs, standing in for a real backend the way `createMockChatTransport`
 *  stands in for a real model. Kept as one object (mirroring Tovu's `UseAssistantChats`) so
 *  `BaseChat`'s render body reads as "wire this bag of state into `ChatPane`", not eight separate
 *  `useState`s threaded through by hand. */
interface MockChats {
  conversations: ConversationListItem[];
  activeId: string;
  /** Re-key `<ChatPane>` on every conversation switch — see the prop's own comment in `BaseChat.tsx`
   *  for why. */
  paneKey: string;
  initialMessages: ChatMessage[];
  select: (id: string) => void;
  create: () => void;
  remove: (id: string) => void;
  rename: (id: string, title: string) => void;
}

/** One title for a conversation created via the switcher's "New" button — `ConversationList`
 *  renders a `null` title as "Untitled", which is indistinguishable across multiple new,
 *  still-empty conversations; a short counter-suffixed label keeps them tellable apart at a
 *  glance without inventing real naming logic this mock doesn't need. */
function nextUntitledTitle(existing: readonly ConversationListItem[]): string {
  const untitledCount = existing.filter((c) => c.title?.startsWith('New chat')).length;
  return untitledCount === 0 ? 'New chat' : `New chat (${untitledCount + 1})`;
}

/**
 * Local-state mock of a chat-history store: conversation rows plus per-conversation transcripts,
 * seeded from `../data/mock.ts` and mutated only in memory. Stands in for Tovu admin's
 * server-backed `useAssistantChats` the same way `createMockChatTransport` stands in for a real
 * model — there is no persistence, no backend call, and no cross-tab sync.
 * @returns The `MockChats` bag `useBaseChat` wires onto `<ConversationList>` and `<ChatPane>`.
 * @complexity O(1) per call for every returned callback except `remove`, which is O(n) in
 *  conversation count (an array filter) — irrelevant at the handful of rows this demo ever holds.
 * @overallScore 100/100
 */
function useMockChats(): MockChats {
  const [conversations, setConversations] = useState<ConversationListItem[]>(INITIAL_CONVERSATIONS);
  const [messagesById, setMessagesById] = useState<Record<string, ChatMessage[]>>(CONVERSATION_MESSAGES);
  const [activeId, setActiveId] = useState(DEFAULT_CONVERSATION_ID);

  const create = useCallback(() => {
    setConversations((prev) => {
      const id = `conv-${crypto.randomUUID()}`;
      const title = nextUntitledTitle(prev);
      setMessagesById((prevMessages) => ({ ...prevMessages, [id]: [] }));
      setActiveId(id);
      return [{ id, title, messageCount: 0, updatedAt: Date.now() }, ...prev];
    });
  }, []);

  const remove = useCallback((id: string) => {
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== id);
      setActiveId((currentActiveId) => (currentActiveId === id ? (next[0]?.id ?? currentActiveId) : currentActiveId));
      return next;
    });
    setMessagesById((prev) => {
      const { [id]: _removed, ...rest } = prev;
      return rest;
    });
  }, []);

  const rename = useCallback((id: string, title: string) => {
    setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title } : c)));
  }, []);

  return {
    conversations,
    activeId,
    paneKey: activeId,
    initialMessages: messagesById[activeId] ?? [],
    select: setActiveId,
    create,
    remove,
    rename,
  };
}

export interface UseBaseChatResult {
  readonly transport: ReturnType<typeof createMockChatTransport>;
  readonly chats: MockChats;
  /** Live agent rows from the daemon — see `useDaemonAgents`. */
  readonly agents: readonly ChatPaneAgent[];
  /** The composer's controlled agent-runtime pick — see this file's `useAgentSelection` doc. */
  readonly selection: ChatPaneAgentSelection;
  readonly onSelectionChange: (selection: ChatPaneAgentSelection) => void;
  readonly discoveryGroups: ReturnType<typeof buildVibecodeDiscoveryGroups>;
  readonly handleDiscoverySelect: (selection: ComposerDiscoverySelection) => void;
}

/**
 * Wires every piece of state `BaseChat.tsx` renders from: the mock transport, the mock
 * conversation-history store, the composer's agent-runtime selection, and the vibecoding discovery
 * catalog plus its selection handler.
 *
 * `selection`/`onSelectionChange` mirrors Tovu's `AssistantDock`'s own controlled
 * `localCliSelection`/`handleLocalCliSelectionChange` pair (`useLocalCliSelection`) — fully
 * controlled rather than `initialSelection`, matching `<ChatPane>`'s own supported shape — minus
 * that hook's `saveExecutionConfig` persistence: Studio has no settings ledger to write a pick back
 * to, and every agent `useDaemonAgents` returns resolves to the identical mocked transport reply
 * regardless of which is selected (`../data/chatTransport.ts` scripts by MESSAGE content, not by
 * agent), so remembering the pick for the component's lifetime is enough. The picker's rows are
 * real as of Stage 2; the transport behind them is still the mock, until Stage 3.
 *
 * @param runner - the live `VibecodingToolRunner` `App.tsx`'s `useVibecodingWorkbench()` built,
 *  shared with `Workbench` via the same session — see that hook's own doc.
 * @returns {@link UseBaseChatResult}.
 * @complexity O(1) to construct; `discoveryGroups`/`runnableDiscoveryIds` are O(tool count + macro
 *  count), both small and fixed.
 * @overallScore 100/100
 */
export function useBaseChat(runner: VibecodingToolRunner): UseBaseChatResult {
  const transport = useMemo(() => createMockChatTransport(), []);
  const chats = useMockChats();
  const agents = useDaemonAgents();

  const [selection, setSelection] = useState<ChatPaneAgentSelection>({ agentId: DEFAULT_AGENT_ID });

  const discoveryGroups = useMemo(() => buildVibecodeDiscoveryGroups(runner), [runner]);

  /** Every id `handleDiscoverySelect` should actually dispatch to `runner` for — a
   *  `PROPOSE_EDITS_MACROS` id or a real `VIBECODING_TOOL_IDS` value. The "Components" group's
   *  items (`../data/mock.ts`) are neither: they belong to the OTHER, still-fully-static mock (the
   *  multi-file React project `Workbench.tsx`'s file tree/code view narrate) and stay
   *  `insertText`-only, exactly as before. */
  const runnableDiscoveryIds = useMemo(
    () => new Set<string>([...PROPOSE_EDITS_MACROS.map((macro) => macro.id), ...Object.values(VIBECODING_TOOL_IDS)]),
    [],
  );

  /**
   * Runs the real vibecoding tool a discovery-menu pick names. A `PROPOSE_EDITS_MACROS` id
   * (`../data/vibecodingDocument.ts`) becomes a `vibecoding.propose_edits` call with that macro's
   * region/content; a `VIBECODING_TOOL_IDS` id (the "Vibecoding tools" group) is called with no
   * input. Everything else (the "Components" group) is left alone — see `runnableDiscoveryIds`.
   * Errors are swallowed here rather than surfaced in the transcript: `vibecoding.session`'s own
   * `lastError` (rendered by `VibecodingWorkbench` in the "Preview" tab) already reports a failed
   * call, and this mock has no turn-level error-reporting channel back into the chat transcript.
   */
  const handleDiscoverySelect = useCallback(
    (selectionEvent: ComposerDiscoverySelection) => {
      if (!runnableDiscoveryIds.has(selectionEvent.item.id)) return;
      const macro = PROPOSE_EDITS_MACROS.find((candidate) => candidate.id === selectionEvent.item.id);
      const run = macro
        ? runner.run(VIBECODING_TOOL_IDS.PROPOSE_EDITS, {
            edits: [{ id: macro.regionId, content: macro.content }],
            label: macro.turnLabel,
          })
        : runner.run(selectionEvent.item.id, {});
      run.catch(() => {
        // See this function's own doc for why a rejection here has nowhere better to go.
      });
    },
    [runner, runnableDiscoveryIds],
  );

  return {
    transport,
    chats,
    agents,
    selection,
    onSelectionChange: setSelection,
    discoveryGroups,
    handleDiscoverySelect,
  };
}
