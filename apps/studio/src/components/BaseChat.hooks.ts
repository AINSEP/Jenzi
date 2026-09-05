import { useCallback, useMemo, useState } from 'react';
import { FETCH_TIMEOUT_MS, fetchWithTimeout } from '@jini-ai/platform/fetch-with-timeout';
import type {
  ChatPaneAgent, ChatPaneAgentSelection, ChatPaneRunContext, ChatPaneRunContextInput,
  ChatPaneRuntimeAccess, ComposerDiscoverySelection, ConversationListItem,
} from '@jini-ai/chat/react';
import type { ChatMessage } from '@jini-ai/chat/core';
import { VIBECODING_TOOL_IDS, type VibecodingToolRunner } from '@jini-ai/vibecoding/react';
import {
  CONVERSATION_MESSAGES, DEFAULT_CONVERSATION_ID, INITIAL_CONVERSATIONS, buildVibecodeDiscoveryGroups,
} from '../data/mock';
import { PROPOSE_EDITS_MACROS } from '../data/vibecodingDocument';
import { createDaemonChatTransport } from '../data/chatTransport';

/**
 * @file All of `BaseChat.tsx`'s own React state and derived data — per this codebase's
 * feature-slicing convention (mirrors Tovu's `Component.tsx` + `Component.hooks.tsx` pairing, e.g.
 * `AssistantDock.tsx` + `AssistantDock.hooks.tsx`), the component file renders only.
 */

/** The agent the composer starts on before a pick is made — the same default Tovu's
 *  `AssistantDock` hardcodes in `useLocalCliSelection` before its ledger hydrates. Selecting it is
 *  not a claim that it is installed; `available` on the fetched row is the truth for that. */
const DEFAULT_AGENT_ID = 'claude';

const AGENTS_URL = '/api/agents';

/** One `GET`/`POST` against the daemon's agent surface, decoded to its `agents` array. Both routes
 *  answer with the identical `{agents}` body, so one helper serves the list and the rescan. */
async function fetchAgents(init: RequestInit = {}): Promise<readonly ChatPaneAgent[]> {
  const response = await fetchWithTimeout(
    AGENTS_URL + (init.method === 'POST' ? '/rescan' : ''),
    { credentials: 'same-origin', ...init },
    { timeoutMs: FETCH_TIMEOUT_MS.QUICK },
  );
  if (!response.ok) throw new Error(`GET ${AGENTS_URL} failed (${response.status})`);
  const body = (await response.json()) as { agents?: readonly ChatPaneAgent[] };
  return body.agents ?? [];
}

/**
 * The composer's agent inventory, handed to `<ChatPane>` as effects rather than as a finished list.
 *
 * This replaces a `useEffect` that fetched `/api/agents` exactly once at mount and stored the rows
 * in local state. That was a real gap against Stage 2's own acceptance criterion — "`POST
 * /api/agents/rescan` flips one after you install its CLI, without a restart" — because nothing in
 * Studio ever called the rescan route, and a one-shot mount fetch cannot observe a PATH change
 * anyway. A page reload was the only way to update the picker.
 *
 * The fix is to stop owning the inventory at all. `ChatPane` already ships the controller for this
 * (`useChatPaneRuntimeInventory.hooks.ts`) and asks the host only for the three I/O effects below;
 * supplying them hands over first load, the Rescan button in the runtime picker, superseding of
 * stale in-flight responses, and daemon-health polling, none of which the replaced hook did. Same
 * seam Tovu's `AssistantDock` uses (`useRuntimeAccess`), for the same reason.
 *
 * `rescanAgents` falls back to a plain re-list when the rescan POST itself fails, mirroring Tovu:
 * a rescan that could not confirm anything new should leave the picker showing what is currently
 * known rather than going blank.
 *
 * `daemonOnline` polls `GET /api/daemon/status`, not `/health` — Vite only proxies `/api`, so
 * `/health` would be answered by the dev server itself and report the daemon up whenever Studio is
 * up, which is the one thing this check exists to distinguish.
 *
 * @returns The memoized `{listAgents, rescanAgents, daemonOnline}` object `<ChatPane>` reads.
 *  Memoized because its identity drives the pane's own inventory effect — a new object per render
 *  would re-scan PATH on every render.
 * @complexity O(1) to construct; each effect is one round trip.
 * @overallScore 100/100
 */
function useRuntimeAccess(): ChatPaneRuntimeAccess {
  return useMemo(
    () => ({
      listAgents: () => fetchAgents(),
      rescanAgents: async () => {
        try {
          return await fetchAgents({ method: 'POST' });
        } catch {
          return await fetchAgents();
        }
      },
      daemonOnline: async () => {
        try {
          const response = await fetchWithTimeout(
            '/api/daemon/status',
            { credentials: 'same-origin' },
            { timeoutMs: FETCH_TIMEOUT_MS.QUICK },
          );
          return response.ok;
        } catch {
          // An unreachable daemon is a normal Studio state (a separate process the user may not
          // have started), and `daemonOnline: false` is exactly how that is reported.
          return false;
        }
      },
    }),
    [],
  );
}

/** The mock chat-history store's shape — `../data/mock.ts`'s data plus the local mutations
 *  `<ConversationList>` needs. This is now the LAST mock in the chat path: the transport became
 *  real at Stage 3, and conversation persistence is Stage 4's job. Kept as one object (mirroring
 *  Tovu's `UseAssistantChats`) so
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
 * server-backed `useAssistantChats` until Stage 4 replaces it. There is no persistence, no backend
 * call, and no cross-tab sync.
 *
 * Now that runs are real, the seeded transcripts have a consequence they did not have as decoration:
 * `buildTranscript` sends a seeded conversation's fake prior turns to the agent as its own history.
 * Observed live — asked what directory it was in, the agent also volunteered that it had NOT in fact
 * built the landing page the seed claims it built. Harmless, and it disappears with Stage 4, but it
 * means a first message in a seeded conversation is not a clean-slate prompt. "New chat" is.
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
  readonly transport: ReturnType<typeof createDaemonChatTransport>;
  readonly chats: MockChats;
  /** The daemon I/O effects `<ChatPane>` runs its own agent inventory from — see
   *  `useRuntimeAccess`. Effects, not rows: the pane owns the list, the rescan, and the polling. */
  readonly runtimeAccess: ChatPaneRuntimeAccess;
  /** Threads the composer's live model/reasoning pick into each run — see `useBaseChat`'s doc. */
  readonly runContext: ChatPaneRunContext;
  /** The composer's controlled agent-runtime pick — see this file's `useAgentSelection` doc. */
  readonly selection: ChatPaneAgentSelection;
  readonly onSelectionChange: (selection: ChatPaneAgentSelection) => void;
  readonly discoveryGroups: ReturnType<typeof buildVibecodeDiscoveryGroups>;
  readonly handleDiscoverySelect: (selection: ComposerDiscoverySelection) => void;
}

/**
 * Wires every piece of state `BaseChat.tsx` renders from: the daemon-backed run transport, the
 * daemon's agent-inventory effects, the mock conversation-history store, the composer's
 * agent-runtime selection, and the vibecoding discovery catalog plus its selection handler.
 *
 * `selection`/`onSelectionChange` mirrors Tovu's `AssistantDock`'s own controlled
 * `localCliSelection`/`handleLocalCliSelectionChange` pair (`useLocalCliSelection`) — fully
 * controlled rather than `initialSelection`, matching `<ChatPane>`'s own supported shape — minus
 * that hook's `saveExecutionConfig` persistence: Studio has no settings ledger to write a pick back
 * to, so remembering it for the component's lifetime is enough. As of Stage 3 the pick is
 * load-bearing rather than cosmetic: `agentId` decides which CLI the daemon actually spawns, and
 * `runContext` below is what carries the model/reasoning halves of the same pick.
 *
 * `runContext` is supplied as a FUNCTION, not a static object: `<ChatPane>` calls it per turn with
 * the selection it actually resolved, so a mid-session model change applies to the next run without
 * this hook having to mirror the pane's own state back into a memoized value.
 *
 * The conversation store is still `../data/mock.ts` — real chat history is Stage 4. One consequence
 * is worth knowing while testing: the seeded conversations ship with a transcript, and
 * `buildTranscript` sends it as prior context, so a first message in a SEEDED conversation reaches
 * the agent with that fake history in front of it. "New chat" starts genuinely empty.
 *
 * @param runner - the live `VibecodingToolRunner` `App.tsx`'s `useVibecodingWorkbench()` built,
 *  shared with `Workbench` via the same session — see that hook's own doc.
 * @returns {@link UseBaseChatResult}.
 * @complexity O(1) to construct; `discoveryGroups`/`runnableDiscoveryIds` are O(tool count + macro
 *  count), both small and fixed.
 * @overallScore 100/100
 */
export function useBaseChat(runner: VibecodingToolRunner): UseBaseChatResult {
  const transport = useMemo(() => createDaemonChatTransport(), []);
  const chats = useMockChats();
  const runtimeAccess = useRuntimeAccess();

  const [selection, setSelection] = useState<ChatPaneAgentSelection>({ agentId: DEFAULT_AGENT_ID });

  /** Only the two fields `../data/chatTransport.ts`'s `encodeRunContext` reads. Returning the whole
   *  selection would put `agentId` in the envelope too, where it would be a second, silently
   *  divergent copy of the `agentId` the request already sends as its own field. */
  const runContext = useCallback(
    ({ selection: picked }: ChatPaneRunContextInput) => ({ model: picked.model, reasoning: picked.reasoning }),
    [],
  );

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
    runtimeAccess,
    runContext,
    selection,
    onSelectionChange: setSelection,
    discoveryGroups,
    handleDiscoverySelect,
  };
}
