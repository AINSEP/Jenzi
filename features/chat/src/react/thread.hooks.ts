import { type ChatInvoke, type RecentChat } from '../contract.ts';
import type { ChatDockPorts } from './ports';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { startVisibleInterval } from '@jini-ai/ui/visible-interval';
import { useAssistantChats, type UseAssistantChats } from '@jini-ai/admin/shell/hooks/use-assistant-chats.hooks';
import { createBrowserSessionStore } from '@jini-ai/chat/browser/session-store';
import { type ChatMessage } from '@jini-ai/chat/core';
import { createAssistantChatsClient, createBrowserChatQueueStorage, createLastConversationStore } from '@jini-ai/chat/react';
import { newestIdleChat } from './thread-picker';

const queuePrefix = (scope: string) => `jenzi:queue:v1:${encodeURIComponent(scope)}:`;
export const queueStorageFor = (scope: string) => createBrowserChatQueueStorage({ prefix: queuePrefix(scope) });

/** Purge only this Jenzi app's slots, including threads that were never sent. */
export function clearAppChatQueue(appId: string) {
  let keys: string[];
  try { keys = Object.keys(window.localStorage); }
  catch { return; } // The same browser privacy settings can prevent the original queue write.
  const prefix = queuePrefix(appId);
  const storage = queueStorageFor(appId);
  for (const key of keys) {
    if (key.startsWith(prefix)) storage.write({ conversationId: key.slice(prefix.length), value: null });
  }
}

/** Deletes a chat and the unsent messages this browser kept for it. */
async function deleteChat(invoke: ChatInvoke, appId: string | undefined, id: string) {
  await invoke('chat.delete', { appId, id });
  queueStorageFor(appId ?? 'agent').write({ conversationId: id, value: null });
}

function validateMessage({ value }: { value: unknown }): boolean {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<ChatMessage>;
  return typeof message.id === 'string' && typeof message.content === 'string'
    && (message.role === 'user' || message.role === 'assistant');
}

type HistoryPorts = Pick<ChatDockPorts, 'invoke' | 'isAppId'>;
type HistoryScope = HistoryPorts & { appId: string | undefined; scope: string };
type ChatsClient = ReturnType<typeof createAssistantChatsClient>;

function legacyThreadId({ raw, isAppId }: { raw: string | null; isAppId: ChatDockPorts['isAppId'] }) {
  try {
    const id: unknown = JSON.parse(raw ?? 'null');
    return typeof id === 'string' && isAppId(id) ? id : undefined;
  } catch { return undefined; }
}

function decodeLegacySnapshot({ key, raw }: { key: string; raw: string }) {
  let invalid = false;
  const { messages } = createBrowserSessionStore({
    // The shared storage reader clears invalid entries. Give it only a snapshot so unreadable
    // browser data remains recoverable and the source can only be removed after acknowledgement.
    storage: { getItem: () => raw, setItem: () => {}, removeItem: () => {} },
    transcriptKey: key, maxMessages: Number.MAX_SAFE_INTEGER, maxBytes: Number.MAX_SAFE_INTEGER, validateMessage,
    onFailure: () => { invalid = true; },
  }).load({});
  return invalid ? null : messages;
}

// The server owns durable history. Only this tab should restore its selected
// transcript and reattach to its active run when the document reloads.
function tabConversation(scope: string) {
  let storage: Storage | null = null;
  try { storage = window.sessionStorage; } catch { /* Unavailable storage disables auto-restore. */ }
  return createLastConversationStore({ scope: 'jenzi:' + scope }, { storage });
}

function bindLegacyHistory({ appId, scope, invoke, isAppId }: HistoryScope) {
  const threadKey = 'jenzi-thread:' + scope;
  const transcriptKey = 'jenzi-chat:' + scope;
  const remembered = tabConversation(scope);
  const lastConversation = { ...remembered, read() {
    try { return remembered.read() ?? legacyThreadId({ raw: localStorage.getItem(threadKey), isAppId }) ?? null; }
    catch { return null; }
  } };
  async function migrateSnapshot() {
    let raw: string | null, thread: string | null;
    try { raw = localStorage.getItem(transcriptKey); thread = localStorage.getItem(threadKey); }
    catch { return; }
    if (raw === null) return;
    const messages = decodeLegacySnapshot({ key: transcriptKey, raw });
    if (messages === null) return;
    await invoke('chat.import', { appId, id: legacyThreadId({ raw: thread, isAppId }), messages });
    try {
      // A stale tab can still be writing the old keys. Never use an old acknowledgement to
      // clean up a newer snapshot. Keep both keys for a subsequent import when they changed.
      if (localStorage.getItem(transcriptKey) !== raw || localStorage.getItem(threadKey) !== thread) return;
      localStorage.removeItem(transcriptKey);
      localStorage.removeItem(threadKey);
    } catch { /* If cleanup fails, retrying an acknowledged snapshot is harmless. */ }
  }
  let migration: Promise<void> | undefined;
  return { lastConversation, migrate: () => migration ??= migrateSnapshot().finally(() => { migration = undefined; }) };
}

function bindThreadScope(input: HistoryScope & { chatClient: ChatsClient; markRestored: () => void }) {
  const { appId, invoke, chatClient, markRestored } = input;
  const { lastConversation, migrate } = bindLegacyHistory(input);
  const rememberedId = lastConversation.read();
  async function list() { await migrate(); return invoke('chat.list', { appId }); }
  let initialList: ReturnType<typeof list> | undefined;
  let checkedRestore = false;
  return { lastConversation, rememberedId, port: {
    listConversations() {
      if (rememberedId === null || checkedRestore) return list();
      // Strict Mode may request the first list twice. Give the UI and Jini the same
      // result so one response cannot enable the old pane while the other restores it.
      return initialList ??= list().then(conversations => {
        if (chatClient.resolveRememberedConversation({ remembered: rememberedId, conversations, listFailed: false }) !== 'restore') {
          markRestored();
        }
        return conversations;
      }, error => {
        markRestored();
        throw error;
      }).finally(() => { checkedRestore = true; initialList = undefined; });
    },
    async createConversation() { await migrate(); return invoke('chat.create', { appId }, AbortSignal.timeout(8000)); },
    async loadMessages({ conversationId }: { conversationId: string }) {
      const messages = await invoke('chat.messages', { appId, id: conversationId });
      // Legacy stream-only messages have no server checkpoint to resume.
      return messages.map(message => (message.runStatus === 'queued' || message.runStatus === 'running') &&
        message.lastRunEventId === undefined ? { ...message, runStatus: 'canceled' as const } : message);
    },
    async saveMessage({ conversationId, message }: { conversationId: string; message: ChatMessage }) {
      await invoke('chat.save', { appId, id: conversationId, message },
        message.role === 'user' ? AbortSignal.timeout(8000) : undefined);
    },
    async renameConversation({ id, title }: { id: string; title: string }) { await invoke('chat.rename', { appId, id, title }); },
    async deleteConversation({ id }: { id: string }) { await deleteChat(invoke, appId, id); },
  } };
}

export type AppChatLinks = { apps: { id: string; name: string }[]; open: (appId: string, threadId: string) => void };
type DockChat = UseAssistantChats['conversations'][number];
type ThreadPort = ReturnType<typeof bindThreadScope>['port'];

/** An app opened in a fresh tab lands on its newest stored chat. A remembered chat always wins.
 * A closed dock waits: looking reads a transcript. Returns true while the lookup is still pending. */
function useNewestAppChat({ scope, wanted, port, chats }: {
  scope: string; wanted: boolean; port: ThreadPort; chats: UseAssistantChats;
}) {
  const [checked, setChecked] = useState<string>();
  const current = useRef(chats);
  current.current = chats;
  // Once any chat is open the lookup is over, so deleting the last chat cannot restart it.
  useLayoutEffect(() => { if (chats.activeId !== null) setChecked(scope); }, [chats.activeId, scope]);
  const [asked, setAsked] = useState<string>();
  const completed = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (wanted && completed.current !== scope) setAsked(scope);
  }, [scope, wanted]);
  useEffect(() => {
    if (asked !== scope) return;
    let alive = true;
    const settle = () => { setAsked(undefined); setChecked(scope); };
    newestIdleChat(port).then(id => {
      if (!alive) return;
      completed.current = scope;
      // Stay in the opening state until the chosen transcript is the open one.
      if (id && current.current.activeId === null) current.current.select({ id });
      else settle();
    }, () => { if (alive) settle(); });
    return () => { alive = false; };
  }, [scope, asked, port]);
  return (wanted || asked === scope) && checked !== scope && chats.activeId === null;
}

/** The header and history menu share the same durable creation and restore controller. */
export function useNewChatAction({ activeId, create }: Pick<UseAssistantChats, 'activeId' | 'create'>) {
  const [failedAt, setFailedAt] = useState<string | null>();
  const start = useCallback(() => {
    setFailedAt(undefined);
    void create().catch(() => setFailedAt(activeId));
  }, [create, activeId]);
  return { start, failed: failedAt === activeId };
}

/** Dashboard list: its own chats plus the newest from every app, so work started inside an app is not hidden. */
export function mergeAppChats({ own, recent, names }: {
  own: DockChat[]; recent: RecentChat[]; names: ReadonlyMap<string, string>;
}): { conversations: DockChat[]; foreign: ReadonlyMap<string, string> } {
  const foreign = new Map<string, string>();
  const shown: DockChat[] = [];
  for (const chat of recent) {
    if (chat.appId === null || !names.has(chat.appId) || own.some(({ id }) => id === chat.id)) continue;
    foreign.set(chat.id, chat.appId);
    shown.push({ id: chat.id, title: `${names.get(chat.appId)} · ${chat.title ?? 'New chat'}${chat.running ? ' (running)' : ''}`,
      titleSource: 'fallback', messageCount: chat.messageCount, createdAt: chat.updatedAt, updatedAt: chat.updatedAt });
  }
  return { conversations: [...own, ...shown].sort((a, b) => b.updatedAt - a.updatedAt), foreign };
}

/** Open an app on a chat: remember it as that app's last chat, so the app's own dock lands on it. */
export function rememberAppChat({ appId, threadId }: { appId: string; threadId: string }) {
  tabConversation(appId).write(threadId);
}

type CreationLookups = { unsupported: boolean; pending: Map<string, Promise<string | undefined>> };
const creationLookups = new WeakMap<ChatDockPorts, CreationLookups>();

// Hot reload can install a client before its server route. Share pending requests
// across remounts, caching only a definitive protocol mismatch for this document.
function creationLookup(appId: string, ports: ChatDockPorts) {
  const state: CreationLookups = creationLookups.get(ports) ?? { unsupported: false, pending: new Map() };
  creationLookups.set(ports, state);
  if (state.unsupported) return Promise.resolve(undefined);
  const pending = state.pending.get(appId);
  if (pending) return pending;
  const lookup = ports.invoke('chat.creation', { appId }, AbortSignal.timeout(6000)).then(
    result => result?.threadId,
    (error: unknown) => {
      if (ports.statusOf(error) === 400 && error instanceof Error && error.message === 'Unknown chat action.') {
        state.unsupported = true;
      }
      return undefined;
    },
  ).finally(() => state.pending.delete(appId));
  state.pending.set(appId, lookup);
  return lookup;
}

/** Keep the original transcript in main chat. Only the explicit link switches scopes. */
export function useCreationChat(appId: string | undefined, ports: ChatDockPorts) {
  const [target, setTarget] = useState<{ appId: string; threadId?: string }>();
  useEffect(() => {
    if (!appId) return;
    let mounted = true;
    void creationLookup(appId, ports).then(threadId => {
      if (mounted) setTarget({ appId, threadId });
    });
    return () => { mounted = false; };
  }, [appId, ports]);
  const restart = !!appId && creationLookups.get(ports)?.unsupported === true;
  const threadId = !restart && target?.appId === appId ? target?.threadId : undefined;
  const openCreation = threadId ? () => {
    rememberAppChat({ appId: 'agent', threadId });
    ports.openMainChat();
  } : undefined;
  return { openCreation, restart };
}

/** Poll the other apps' chats only while a chat surface (docked or full page) is on screen. */
function useRecentAppChats(invoke: ChatInvoke, enabled: boolean) {
  const [recent, setRecent] = useState<RecentChat[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => { invoke('chat.recent', { limit: Number.MAX_SAFE_INTEGER }).then(rows => { if (alive) setRecent(rows); }, () => {}); };
    load();
    const stop = startVisibleInterval({ tick: load, periodMs: 8_000 });
    return () => { alive = false; stop(); };
  }, [enabled, invoke, tick]);
  const reload = useCallback(() => setTick(count => count + 1), []);
  return { recent, reload };
}

/** Bind scoped storage and the one-time legacy import to Jini's history controller. */
export function bindScopedThread({ invoke, isAppId, statusOf }: HistoryPorts & Pick<ChatDockPorts, 'statusOf'>) {
  const chatClient = createAssistantChatsClient({ ports: {
    statusOf: ({ error }) => statusOf(error),
    sleep: ({ delayMs }) => new Promise((resolve) => setTimeout(resolve, delayMs)),
    reportPermanent: ({ conversationId, messageId, error }) =>
      console.error('Jenzi could not save a chat message', { conversationId, messageId, error }),
    requestRunPrefixes: [],
  } });
  const adminClient = { useAssistantChats(...args: Parameters<typeof chatClient.useAssistantChats>) {
    const chats = chatClient.useAssistantChats(...args);
    return { ...chats, async persistUserTurn(input: Parameters<typeof chats.persistUserTurn>[0]) {
      await chats.persistUserTurn(input);
    } };
  } };
  return function useScopedThread(appId?: string, links?: AppChatLinks, visible = true): UseAssistantChats & { opening: string | undefined } {
    const scope = appId ?? 'agent';
    const [restored, setRestored] = useState(false);
    const [creating, setCreating] = useState(false);
    const { lastConversation, rememberedId, port } = useMemo(() =>
      bindThreadScope({ appId, scope, invoke, isAppId, chatClient, markRestored: () => setRestored(true) }), [appId, scope]);
    const chats = useAssistantChats({ port, client: adminClient, lastConversation });
    useLayoutEffect(() => {
      // Jini commits the transcript and active ID together. The list response alone is
      // not enough to let controls on the placeholder pane accept input.
      if (rememberedId !== null && chats.activeId !== null) setRestored(true);
    }, [rememberedId, chats.activeId]);
    const create = useCallback(async () => {
      setCreating(true);
      try { await chats.create(); }
      finally { setCreating(false); }
    }, [chats.create]);
    const looking = useNewestAppChat({ scope, wanted: visible && appId !== undefined && rememberedId === null, port, chats });
    // A transcript that failed to load leaves no active chat. Jini then shows the reason and Try again, so stop waiting.
    const restoring = looking || (rememberedId !== null && !restored && chats.activeId === null && !chats.loadFailure);
    const { recent, reload } = useRecentAppChats(invoke, visible && appId === undefined && links !== undefined);
    const merged = useMemo(() => appId === undefined && links ? mergeAppChats({ own: chats.conversations, recent,
      names: new Map(links.apps.map(app => [app.id, app.name])) }) : undefined, [appId, links, chats.conversations, recent]);
    const opening = restoring ? 'Restoring chat…' : creating ? 'Opening new chat…' : undefined;
    if (!merged || !links) return { ...chats, create, opening };
    const select: UseAssistantChats['select'] = ({ id }) => {
      const owner = merged.foreign.get(id);
      if (owner) { rememberAppChat({ appId: owner, threadId: id }); links.open(owner, id); } else chats.select({ id });
    };
    // A chat listed from another app is renamed or deleted in that app's own chat list.
    const remove: UseAssistantChats['remove'] = async input => {
      const owner = merged.foreign.get(input.id);
      if (!owner) return chats.remove(input);
      await deleteChat(invoke, owner, input.id);
      reload();
    };
    const rename: UseAssistantChats['rename'] = async input => {
      const owner = merged.foreign.get(input.id);
      if (!owner) return chats.rename(input);
      await invoke('chat.rename', { appId: owner, id: input.id, title: input.title });
      reload();
    };
    return { ...chats, conversations: merged.conversations, create, opening, select, remove, rename };
  };
}
