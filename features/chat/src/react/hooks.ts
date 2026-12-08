import { engineNames, type PreviewRepairIntent, type WindowEvent } from '../contract.ts';
import type { ChatDockPorts, Landing } from './ports';
import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CHAT_DISPLAY_KEYS, readChatDisplayPreferences } from '@jini-ai/admin/shell/components/AssistantDock/chat-display-preferences';
import { PREFER_SUBAGENTS_KEY, REPLY_LENGTH_KEY, readAssistantRuntimePreferences } from '@jini-ai/admin/shell/components/AssistantDock/assistant-runtime-preferences';
import { CHAT_AGENT_PLUGINS_KEY, readChatAgentPlugins } from '@jini-ai/admin/shell/components/AssistantDock/chat-agent-plugin-preferences';
import { isSelectionNormalizationEcho } from '@jini-ai/admin/shell/components/AssistantDock/local-cli-selection-echo';
import { useAssistantChats, type UseAssistantChats } from '@jini-ai/admin/shell/hooks/use-assistant-chats.hooks';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { createBrowserSessionStore } from '@jini-ai/chat/browser/session-store';
import { buildTranscript, type AgentEvent, type ChatMessage, type ChatTransport } from '@jini-ai/chat/core';
import { createAssistantChatsClient, createLastConversationStore, resolveChatPaneSelection, type ChatPaneAgentSelection } from '@jini-ai/chat/react';
import { useChatPane, type UseChatPaneOptions } from '@jini-ai/chat/react/chat-pane';
import { createFetchSseTransport, mapJsonChatSseFrame } from '@jini-ai/chat/transports/fetch-sse';

const newChatDrafts = new Map<string, string>();
export type SendPreviewRepair = (viewId: string, offer: string) => Promise<void>;
const repairMessage = 'Fix the current React Preview failure.';

/** Jini already caches saved conversations. Keep drafts that don't have a conversation ID yet
 * in this window, where they can survive the shell replacing the dock on a scope change. */
export function useScopedChatPane(appId: string | undefined, options: UseChatPaneOptions,
  repairSender?: { current: SendPreviewRepair | null }, opening?: string) {
  const scope = appId ?? 'agent';
  const startedWithoutId = useRef(options.conversationId == null);
  const { selection: requested, agents, onSelectionChange } = options;
  const choose = useCallback((incoming: ChatPaneAgentSelection) => {
    // The picker echoes its render-time default while the ledger is hydrating. That
    // is a display normalization, not a model change the operator asked to save.
    if (requested && isSelectionNormalizationEcho({ current: requested, incoming, agents, resolveChatPaneSelection })) return;
    onSelectionChange?.(incoming);
  }, [requested, agents, onSelectionChange]);
  const repair = useRef<PreviewRepairIntent | undefined>(undefined);
  const pane = useChatPane({ ...options, runContext: (input) => {
    const context = typeof options.runContext === 'function' ? options.runContext(input) : options.runContext;
    return repair.current && input.prompt === repairMessage ? { ...context, previewRepair: repair.current } : context;
  }, onSelectionChange: choose, initialDraft: options.conversationId == null
    ? newChatDrafts.get(scope) ?? options.initialDraft : options.initialDraft });
  const latest = useRef(pane);
  latest.current = pane;
  useLayoutEffect(() => {
    if (!appId || !repairSender) return;
    const sendRepair: SendPreviewRepair = async (viewId, offer) => {
      const current = latest.current;
      if (opening || repair.current || current.conversation.isStreaming || current.sendBlocker || current.queuedMessages.length) {
        throw new Error('Wait for the current chat activity to finish before repairing Preview.');
      }
      if (current.composer.attachments.length || current.composer.folders?.length || current.isUploadingAttachments) {
        throw new Error('Send or remove the staged attachments before repairing Preview.');
      }
      const { draft } = current.composer;
      repair.current = { viewId, offer };
      try { await current.sendPrompt(repairMessage); }
      finally {
        repair.current = undefined;
        // 0.7.8 clears an unchanged composer after a successful programmatic send.
        // Reapply only the original draft. A newer edit already belongs to the composer.
        if (draft && latest.current.composer.draft === draft) latest.current.composer.setDraft(draft);
      }
    };
    repairSender.current = sendRepair;
    return () => { if (repairSender.current === sendRepair) repairSender.current = null; };
  }, [appId, opening, repairSender]);
  const { draft } = pane.composer;
  useLayoutEffect(() => {
    if (options.conversationId != null) {
      // A first send gives this same pane a real conversation. Its old draft must not reappear.
      if (startedWithoutId.current) newChatDrafts.delete(scope);
      startedWithoutId.current = false;
    } else if (draft) newChatDrafts.set(scope, draft);
    else newChatDrafts.delete(scope);
  }, [scope, options.conversationId, draft]);
  return pane;
}

export function readLocal<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; }
  catch { return fallback; }
}

export function writeLocal(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}

function readLedger() {
  const keys = [...Object.values(CHAT_DISPLAY_KEYS), REPLY_LENGTH_KEY, PREFER_SUBAGENTS_KEY, CHAT_AGENT_PLUGINS_KEY];
  return { values: new Map(keys.map((key) => [key, readLocal(`jenzi:${key}`, null)])) };
}

export function useDockPreferences() {
  const [display, setDisplay] = useState(() => readChatDisplayPreferences(readLedger()));
  const [runtime, setRuntime] = useState(() => readAssistantRuntimePreferences(readLedger()));
  const [plugins, setPlugins] = useState(() => readChatAgentPlugins(readLedger()));
  const [saveFailed, setSaveFailed] = useState(false);
  return {
    display: { preferences: display, saveFailed, update(patch: Partial<typeof display>) {
      setDisplay({ ...display, ...patch });
      setSaveFailed(Object.entries(patch).map(([key, value]) =>
        writeLocal(`jenzi:${CHAT_DISPLAY_KEYS[key as keyof typeof display]}`, value)).includes(false));
    } },
    runtime: { preferences: runtime, saveFailed, update(patch: Partial<typeof runtime>) {
      setRuntime({ ...runtime, ...patch });
      const writes = [];
      if (patch.replyLength) writes.push(writeLocal('jenzi:' + REPLY_LENGTH_KEY, patch.replyLength));
      if (patch.preferSubagents !== undefined) writes.push(writeLocal('jenzi:' + PREFER_SUBAGENTS_KEY, patch.preferSubagents));
      setSaveFailed(writes.includes(false));
    } },
    plugins: { mode: plugins, saveFailed, update(mode: typeof plugins) {
      setPlugins(mode);
      setSaveFailed(!writeLocal(`jenzi:${CHAT_AGENT_PLUGINS_KEY}`, mode));
    } },
  };
}

/** Jini 0.7.5 couples the editor trigger's displayed text and native tooltip. */
export function useFullDockTitleTooltip(fullTitle: string) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const label = () => node.querySelector('button')?.setAttribute('title', fullTitle);
    label();
    const observer = new MutationObserver(label);
    observer.observe(node, { childList: true });
    return () => observer.disconnect();
  }, [fullTitle]);
  return ref;
}

export function useEngineSelection({ useSettings, defaultConfig }: ChatDockPorts['execution']) {
  const settings = useSettings();
  const config = settings.value ?? defaultConfig;
  const { agentId: storedAgentId, modelByAgentId, reasoningByAgentId } = config.localCli;
  const agentId = storedAgentId ?? 'claude';
  const selection = { agentId, model: modelByAgentId?.[agentId], reasoning: reasoningByAgentId?.[agentId] };
  function onSelectionChange(next: ChatPaneAgentSelection) {
    if (!settings.value) return;
    settings.onChange({ ...config, localCli: { agentId: next.agentId,
      modelByAgentId: next.model ? { [next.agentId]: next.model } : {},
      reasoningByAgentId: next.reasoning ? { [next.agentId]: next.reasoning } : {},
    } });
  }
  function setExecutionConfig(change: ExecutionConfig | ((previous: ExecutionConfig) => ExecutionConfig)) {
    if (!settings.value) return;
    const next = typeof change === 'function' ? change(settings.value) : change;
    if (next !== settings.value) settings.onChange(next);
  }
  return { localCliSelection: selection, handleLocalCliSelectionChange: onSelectionChange,
    executionConfig: config, setExecutionConfig, configLoaded: !!settings.value };
}

async function pickerInventory(invoke: ChatDockPorts['invoke'], rescan = false) {
  const agents = await invoke('agent.inventory', { rescan });
  // Jini's selectable rows use the version slot as their status text.
  return agents.map(agent => agent.needsSetup ? { ...agent, version: 'Needs setup' } : agent);
}

export const createRuntimeAccess = (invoke: ChatDockPorts['invoke']) => ({
  listAgents: () => pickerInventory(invoke),
  rescanAgents: () => pickerInventory(invoke, true),
  daemonOnline: async () => true,
});

function validateMessage({ value }: { value: unknown }): boolean {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<ChatMessage>;
  return typeof message.id === 'string' && typeof message.content === 'string'
    && (message.role === 'user' || message.role === 'assistant');
}

function legacyThreadId(raw: string | null, isAppId: ChatDockPorts['isAppId']) {
  try {
    const id: unknown = JSON.parse(raw ?? 'null');
    return typeof id === 'string' && isAppId(id) ? id : undefined;
  } catch { return undefined; }
}

function decodeLegacySnapshot(key: string, raw: string) {
  let invalid = false;
  const { messages } = createBrowserSessionStore({
    // The shared storage reader clears invalid entries. Give it only a snapshot so unreadable
    // browser data remains recoverable and the source can only be removed after acknowledgement.
    storage: { getItem: () => raw, setItem: () => {}, removeItem: () => {} },
    transcriptKey: key, maxMessages: 60, maxBytes: 350_000, validateMessage,
    onFailure: () => { invalid = true; },
  }).load({});
  return invalid ? null : messages;
}

export function bindScopedThread({ invoke, isAppId, statusOf }: Pick<ChatDockPorts, 'invoke' | 'isAppId' | 'statusOf'>) {
  const chatClient = createAssistantChatsClient({ ports: {
    statusOf: ({ error }) => statusOf(error),
    sleep: ({ delayMs }) => new Promise((resolve) => setTimeout(resolve, delayMs)),
    reportPermanent: ({ conversationId, messageId, error }) =>
      console.error('Jenzi could not save a chat message', { conversationId, messageId, error }),
    requestRunPrefixes: [],
  } });

  /** Bind scoped storage and the one-time legacy import to Jini's history controller. */
  return function useScopedThread(appId?: string): UseAssistantChats & { opening: string | undefined } {
    const scope = appId ?? 'agent';
    const [restored, setRestored] = useState(false);
    const [creating, setCreating] = useState(false);
    const { lastConversation, rememberedId, port } = useMemo(() => {
      const remembered = createLastConversationStore({ scope: 'jenzi:' + scope });
      const threadKey = 'jenzi-thread:' + scope;
      const transcriptKey = 'jenzi-chat:' + scope;
      const lastConversation = { ...remembered, read() {
        try { return remembered.read() ?? legacyThreadId(localStorage.getItem(threadKey), isAppId) ?? null; }
        catch { return null; }
      } };
      async function migrateSnapshot() {
        let raw: string | null, thread: string | null;
        try { raw = localStorage.getItem(transcriptKey); thread = localStorage.getItem(threadKey); }
        catch { return; }
        if (raw === null) return;
        const messages = decodeLegacySnapshot(transcriptKey, raw);
        if (messages === null) return;
        await invoke('chat.import', { appId, id: legacyThreadId(thread, isAppId), messages });
        try {
          // A stale tab can still be writing the old keys. Never use an old acknowledgement to
          // clean up a newer snapshot. Keep both keys for a subsequent import when they changed.
          if (localStorage.getItem(transcriptKey) !== raw || localStorage.getItem(threadKey) !== thread) return;
          localStorage.removeItem(transcriptKey);
          localStorage.removeItem(threadKey);
        } catch { /* If cleanup fails, retrying an acknowledged snapshot is harmless. */ }
      }
      let migration: Promise<void> | undefined;
      const migrate = () => migration ??= migrateSnapshot().finally(() => { migration = undefined; });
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
              setRestored(true);
            }
            return conversations;
          }, error => {
            setRestored(true);
            throw error;
          }).finally(() => { checkedRestore = true; initialList = undefined; });
        },
        async createConversation() { await migrate(); return invoke('chat.create', { appId }); },
        async loadMessages({ conversationId }: { conversationId: string }) {
          const messages = await invoke('chat.messages', { appId, id: conversationId });
          // This transport cannot reattach to a run after navigation. Keep its receipt but end the stale spinner.
          return messages.map((message) => message.runStatus === 'queued' || message.runStatus === 'running'
            ? { ...message, runStatus: 'canceled' as const } : message);
        },
        async saveMessage({ conversationId, message }: { conversationId: string; message: ChatMessage }) {
          await invoke('chat.save', { appId, id: conversationId, message });
        },
        async renameConversation({ id, title }: { id: string; title: string }) { await invoke('chat.rename', { appId, id, title }); },
        async deleteConversation({ id }: { id: string }) { await invoke('chat.delete', { appId, id }); },
      } };
    }, [appId, scope]);
    const chats = useAssistantChats({ port, client: chatClient, lastConversation });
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
    const restoring = rememberedId !== null && !restored && chats.activeId === null;
    return { ...chats, create, opening: restoring ? 'Restoring chat…' : creating ? 'Opening new chat…' : undefined };
  };
}

/** Bind scoped turns and workspace refreshes to Jini's fetch SSE transport. */
export function useScopedTransport(ports: ChatDockPorts, { appId, chats, executionMode, configLoaded, replyLength, preferSubagents, onResult, onSettled, requestAgyApproval, onConfirmation, onTerminalAction }: {
  appId?: string; chats: Pick<UseAssistantChats, 'ensureConversationId' | 'persistUserTurn'>; replyLength: string; preferSubagents: boolean;
  onConfirmation: (event: Extract<WindowEvent, { type: 'confirmation' }>) => void;
  onTerminalAction: (event: Extract<WindowEvent, { type: 'terminal' }>) => void;
  executionMode: ExecutionConfig['mode']; configLoaded: boolean;
  onResult?: (kind: 'app' | 'workspace', data: string) => void; onSettled?: () => void; requestAgyApproval: (signal: AbortSignal) => Promise<void>;
}) {
  const { ensureConversationId, persistUserTurn } = chats;
  return useMemo((): ChatTransport => {
    const transport = createFetchSseTransport({
      endpoint: '/api/tools/call', agentId: 'jenzi',
      fetch: (url, request) => fetch(url, request), ids: () => crypto.randomUUID(),
      async *decode({ source }) {
        // A navigation may replace the dock. Let Jini settle this reply before applying it.
        let landing: Landing | undefined;
        const confirmations = new Set<string>();
        let complete = false;
        try {
          for await (const frame of decodeSseStream({ source })) {
            if (frame.event === 'window') {
              const event = JSON.parse(frame.data) as WindowEvent;
              if (event.type === 'confirmation') {
                if (event.html) confirmations.add(event.token);
                else confirmations.delete(event.token);
                onConfirmation(event);
              } else if (event.type === 'terminal') onTerminalAction(event);
              else if (event.type === 'execution-settings') ports.refreshExecution();
              else if (event.type === 'navigate' || event.type === 'history') landing = event;
            }
            else {
              if (frame.event === 'end') complete = true;
              yield frame;
            }
          }
        } finally {
          for (const token of confirmations) onConfirmation({ type: 'confirmation', token });
          if (complete) {
            ports.completeWindowTurn(appId, landing);
          }
        }
      },
      maxHistoryMessages: 0, maxHistoryMessageChars: 0,
      requestBuilder({ input, message }) {
        if (executionMode === 'local-cli' && (!input.agentId || !Object.hasOwn(engineNames, input.agentId))) throw new Error('Choose an available engine.');
        const previewRepair = input.context?.previewRepair as PreviewRepairIntent | undefined;
        let lastUserIndex = input.history.length - 1;
        while (lastUserIndex >= 0 && input.history[lastUserIndex]?.role !== 'user') lastUserIndex--;
        const previous = input.history[lastUserIndex - 1];
        const previousReplyId = previous?.role === 'assistant' && previous.runStatus === 'succeeded' ? previous.id : undefined;
        const history = input.history.slice(0, lastUserIndex).filter((item) => item.role === 'user'
          || (item.content && item.runStatus !== 'failed' && item.runStatus !== 'canceled')).slice(-12);
        const context = buildTranscript({ history }, { maxMessageChars: 1600 });
        const prompt = context && context.length + message.length + 20 <= 60_000
          ? `${context}\n\nCurrent request:\n${message}` : message;
        return {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify({ tool: 'agent.reply', input: {
            id: appId, windowId: ports.shellWindowId(), windowEvents: true, threadId: input.conversationId ?? undefined, prompt, message, replyLength,
            pageContext: ports.readPageContext(), requestedMode: executionMode,
            previewRepair, preferSubagents: previewRepair ? false : preferSubagents,
            previousReplyId: previewRepair ? undefined : previousReplyId, replyId: input.assistantMessageId,
            folders: previewRepair ? undefined : input.folders,
            attachmentRefs: previewRepair ? undefined : input.attachments?.map(({ path }) => path),
            selection: { agentId: input.agentId, model: input.context?.model, reasoning: input.context?.reasoning },
          } }),
        };
      },
      frameMapper({ frame }) {
        if (frame.event === 'agent') return { event: JSON.parse(frame.data) as AgentEvent };
        if (frame.event === 'app') {
          onResult?.('app', frame.data);
          return {};
        }
        if (frame.event === 'workspace') {
          onResult?.('workspace', frame.data);
          return {};
        }
        return mapJsonChatSseFrame({ frame, directiveEventName: 'directive', streamError: 'The engine failed.' });
      },
      copy: { noUserMessage: 'Enter a message.', missingBody: 'The agent response was empty.',
        requestFailed: ({ status }) => `The agent request failed (${status}).` },
    }, { onLifecycle: ({ phase }) => { if (phase === 'aborted' || !appId && phase === 'settled') onSettled?.(); } });

    return { ...transport, async startRun(input, handlers) {
      if (!configLoaded) throw new Error('Wait for AI agent settings to load.');
      if (executionMode === 'local-cli' && input.agentId === 'antigravity') await requestAgyApproval(input.signal);
      const conversationId = input.conversationId ?? await ensureConversationId();
      input.signal.throwIfAborted();
      const user = input.history[input.history.map(({ role }) => role).lastIndexOf('user')];
      if (conversationId && user) {
        const { inputPending: _pending, ...accepted } = user;
        await persistUserTurn({ conversationId, message: accepted });
      }
      return transport.startRun({ ...input, conversationId }, handlers);
    } };
  }, [ports, appId, ensureConversationId, persistUserTurn, executionMode, configLoaded, replyLength, preferSubagents, onResult, onSettled, requestAgyApproval, onConfirmation, onTerminalAction]);
}
