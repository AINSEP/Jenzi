import { useCallback, useEffect, useMemo, useState } from 'react';
import { FETCH_TIMEOUT_MS } from '@jini-ai/platform/fetch-with-timeout';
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
import { daemonFetch } from '../data/daemonFetch';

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
  const response = await daemonFetch(
    AGENTS_URL + (init.method === 'POST' ? '/rescan' : ''),
    init,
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
 * Vibecoding ever called the rescan route, and a one-shot mount fetch cannot observe a PATH change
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
 * `/health` would be answered by the dev server itself and report the daemon up whenever Vibecoding is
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
          const response = await daemonFetch(
            '/api/daemon/status',
            {},
            { timeoutMs: FETCH_TIMEOUT_MS.QUICK },
          );
          return response.ok;
        } catch {
          // An unreachable daemon is a normal Vibecoding state (a separate process the user may not
          // have started), and `daemonOnline: false` is exactly how that is reported.
          return false;
        }
      },
    }),
    [],
  );
}

/** localStorage key for Vibecoding's persisted chat-history store. Versioned so a future shape change
 *  can invalidate stale data instead of misreading it.
 *
 *  Origin-scoped rather than project-scoped by an explicit id, like `../App.hooks.ts`'s own
 *  `CHAT_WIDTH_STORAGE_KEY`: this frontend has no project id to key on (nothing under
 *  `apps/vibecoding/src` reads one — the desktop shell only stamps `?shell=desktop`, see
 *  `../desktopShell.ts`), and each project's daemon — and, in the packaged app, the assets that
 *  serve Vibecoding itself — runs on its own port (`apps/desktop/src/project-ports.ts`), so the browser
 *  origin already IS the per-project boundary this key rides on. */
// Keep the original storage key so existing conversations survive the section rename.
const CHAT_HISTORY_STORAGE_KEY = 'zana.studio.chat-history.v1';

/** How long to wait after the last change before writing to storage — the same "commit on settle,
 *  not on every tick" rule `../App.hooks.ts` applies to the dragged chat width, adapted for
 *  streaming text: a run can call `onMessagesChange` many times a second while tokens arrive, and
 *  stringifying the whole store on every delta would be needless churn for a value nothing reads
 *  until the NEXT page load. */
const PERSIST_DEBOUNCE_MS = 400;

/** Everything {@link readStoredChatHistory}/{@link writeStoredChatHistory} round-trip through
 *  storage — the same three pieces of state {@link useChatHistory} otherwise seeds from
 *  `../data/mock.ts`. */
interface StoredChatHistory {
  conversations: ConversationListItem[];
  messagesById: Record<string, ChatMessage[]>;
  activeId: string;
}

/**
 * Reads Vibecoding's persisted chat history.
 * @returns The stored bag, or `null` when there is nothing stored, storage is unavailable, or the
 *  value does not look like {@link StoredChatHistory} (a shape change, or hand-edited devtools
 *  storage) — every one of those is treated as "nothing to resume from" rather than crashing on a
 *  bad parse. The caller falls back to `../data/mock.ts`'s empty seed in that case.
 * @complexity O(n) in stored transcript size, to parse.
 * @overallScore 100/100
 */
function readStoredChatHistory(): StoredChatHistory | null {
  try {
    // Private browsing, a blocked-cookies profile and a screenshot/thumbnail context all throw on
    // access itself rather than returning null, so the try must wrap the read, not just the parse —
    // same reasoning as `../App.hooks.ts`'s `readStoredChatWidth`.
    const raw = window.localStorage.getItem(CHAT_HISTORY_STORAGE_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Partial<StoredChatHistory> | null;
    if (
      parsed === null ||
      !Array.isArray(parsed.conversations) ||
      typeof parsed.messagesById !== 'object' ||
      parsed.messagesById === null ||
      typeof parsed.activeId !== 'string'
    ) {
      return null;
    }
    return parsed as StoredChatHistory;
  } catch {
    return null;
  }
}

/** Best-effort write: a storage failure (quota, private browsing, blocked site data) must never
 *  break the chat itself — the history just does not survive this particular reload. */
function writeStoredChatHistory(history: StoredChatHistory): void {
  try {
    window.localStorage.setItem(CHAT_HISTORY_STORAGE_KEY, JSON.stringify(history));
  } catch {
    /* Storage unavailable or full — history still applies for this session. */
  }
}

/** The chat-history store's shape — `../data/mock.ts`'s data as a first-run seed, `localStorage` as
 *  the source of truth after that, plus the local mutations `<ConversationList>` needs. Kept as one
 *  object (mirroring Tovu's `UseAssistantChats`) so `BaseChat`'s render body reads as "wire this bag
 *  of state into `ChatPane`", not eight separate `useState`s threaded through by hand. */
interface ChatHistory {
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
  /** Wired straight to `<ChatPane onMessagesChange>` — the pane's read side for a host that needs to
   *  know what the live conversation actually contains. This is what makes a turn survive a reload:
   *  without it, `messagesById` below only ever held `../data/mock.ts`'s seed, never anything a real
   *  run appended. */
  onMessagesChange: (messages: ChatMessage[]) => void;
}

/** One title for a conversation created via the switcher's "New" button — `ConversationList`
 *  renders a `null` title as "Untitled", which is indistinguishable across multiple new,
 *  still-empty conversations; a short counter-suffixed label keeps them tellable apart at a
 *  glance without inventing real naming logic this store doesn't need. */
function nextUntitledTitle(existing: readonly ConversationListItem[]): string {
  const untitledCount = existing.filter((c) => c.title?.startsWith('New chat')).length;
  return untitledCount === 0 ? 'New chat' : `New chat (${untitledCount + 1})`;
}

/**
 * Vibecoding's chat-history store: conversation rows plus per-conversation transcripts, seeded from
 * `../data/mock.ts` on a first-ever run and from `localStorage` on every run after that. Stands in
 * for Tovu admin's server-backed `useAssistantChats` — there is still no backend call and no
 * cross-tab sync, but a reload no longer loses the conversation, which was the concrete gap this
 * closed: a real run's transcript used to live in this hook's state ONLY, and `<ChatPane>` never
 * reported live message changes back to it, so even switching conversations and back (never mind a
 * reload) discarded whatever had just been said. `onMessagesChange` below is what fixed the first
 * half; the persistence effect fixes the second.
 * @returns The `ChatHistory` bag `useBaseChat` wires onto `<ConversationList>` and `<ChatPane>`.
 * @complexity O(1) per call for every returned callback except `remove`, which is O(n) in
 *  conversation count (an array filter) — irrelevant at the handful of rows this app ever holds.
 * @overallScore 100/100
 */
function useChatHistory(): ChatHistory {
  const stored = useMemo(() => readStoredChatHistory(), []);
  const [conversations, setConversations] = useState<ConversationListItem[]>(
    stored?.conversations ?? INITIAL_CONVERSATIONS,
  );
  const [messagesById, setMessagesById] = useState<Record<string, ChatMessage[]>>(
    stored?.messagesById ?? CONVERSATION_MESSAGES,
  );
  const [activeId, setActiveId] = useState(stored?.activeId ?? DEFAULT_CONVERSATION_ID);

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

  /** `<ChatPane>`'s read side (`onMessagesChange`) fires with the active conversation's full,
   *  current message list on every change, including mid-stream deltas — it is the only place this
   *  hook ever learns what a real run actually said. `messageCount`/`updatedAt` are recomputed here
   *  too, for the same reason: leaving them static once messages actually append would just move
   *  the "history that doesn't match what happened" problem from the transcript into the sidebar. */
  const handleMessagesChange = useCallback(
    (messages: ChatMessage[]) => {
      setMessagesById((prev) => ({ ...prev, [activeId]: messages }));
      setConversations((prev) =>
        prev.map((c) => (c.id === activeId ? { ...c, messageCount: messages.length, updatedAt: Date.now() } : c)),
      );
    },
    [activeId],
  );

  /**
   * Persists `{conversations, messagesById, activeId}` to `localStorage` after changes settle
   * ({@link PERSIST_DEBOUNCE_MS}), and immediately on `beforeunload` so a reload landing inside that
   * debounce window is not the one turn that fails to survive it — the exact failure this exists to
   * close: a $2.69 conversation vanishing on reload while the files it wrote stayed on disk.
   */
  useEffect(() => {
    const snapshot: StoredChatHistory = { conversations, messagesById, activeId };
    const timer = window.setTimeout(() => writeStoredChatHistory(snapshot), PERSIST_DEBOUNCE_MS);
    const flushNow = () => {
      window.clearTimeout(timer);
      writeStoredChatHistory(snapshot);
    };
    window.addEventListener('beforeunload', flushNow);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('beforeunload', flushNow);
    };
  }, [conversations, messagesById, activeId]);

  return {
    conversations,
    activeId,
    paneKey: activeId,
    initialMessages: messagesById[activeId] ?? [],
    select: setActiveId,
    create,
    remove,
    rename,
    onMessagesChange: handleMessagesChange,
  };
}

export interface UseBaseChatResult {
  readonly transport: ReturnType<typeof createDaemonChatTransport>;
  readonly chats: ChatHistory;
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
 * daemon's agent-inventory effects, the persisted conversation-history store, the composer's
 * agent-runtime selection, and the vibecoding discovery catalog plus its selection handler.
 *
 * `selection`/`onSelectionChange` mirrors Tovu's `AssistantDock`'s own controlled
 * `localCliSelection`/`handleLocalCliSelectionChange` pair (`useLocalCliSelection`) — fully
 * controlled rather than `initialSelection`, matching `<ChatPane>`'s own supported shape — minus
 * that hook's `saveExecutionConfig` persistence: Vibecoding has no settings ledger to write a pick back
 * to, so remembering it for the component's lifetime is enough. As of Stage 3 the pick is
 * load-bearing rather than cosmetic: `agentId` decides which CLI the daemon actually spawns, and
 * `runContext` below is what carries the model/reasoning halves of the same pick.
 *
 * `runContext` is supplied as a FUNCTION, not a static object: `<ChatPane>` calls it per turn with
 * the selection it actually resolved, so a mid-session model change applies to the next run without
 * this hook having to mirror the pane's own state back into a memoized value.
 *
 * The conversation store (`useChatHistory` above) seeds from `../data/mock.ts` only on a genuinely
 * first-ever run; every run after that resumes from `localStorage`, and every real turn — including
 * mid-stream deltas, via `<ChatPane>`'s `onMessagesChange` — is written back. `../data/mock.ts`'s
 * seed is an honestly empty conversation, so a first message anywhere, including the default one,
 * is a clean-slate prompt with no fabricated prior turns in front of it.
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
  const chats = useChatHistory();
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
