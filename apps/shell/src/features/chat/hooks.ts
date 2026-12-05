import { useCallback, useMemo, useRef, useState } from 'react';
import type { UseAssistantChats } from '@jini-ai/admin/shell/hooks/use-assistant-chats.hooks';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { createBrowserSessionStore } from '@jini-ai/chat/browser/session-store';
import { buildTranscript, persistableMessages, type AgentEvent, type ChatMessage } from '@jini-ai/chat/core';
import type { ChatPaneAgentSelection } from '@jini-ai/chat/react';
import { createFetchSseTransport, mapJsonChatSseFrame } from '@jini-ai/chat/transports/fetch-sse';
import { invoke } from '../../shared/api';
import { engineNames, type AgentReply, type WorkspaceSnapshot } from '../../shared/contracts';

const selectionKey = 'jenzi-engine-selection';

export function readLocal<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; }
  catch { return fallback; }
}

export function writeLocal(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}

export function useEngineSelection() {
  const [selection, setSelection] = useState<ChatPaneAgentSelection>(() => {
    const stored = readLocal<ChatPaneAgentSelection>(selectionKey, { agentId: 'claude' });
    return Object.hasOwn(engineNames, stored.agentId) ? stored : { agentId: 'claude' };
  });
  const onSelectionChange = useCallback((next: ChatPaneAgentSelection) => {
    setSelection(next);
    writeLocal(selectionKey, next);
  }, []);
  return { localCliSelection: selection, handleLocalCliSelectionChange: onSelectionChange };
}

export const runtimeAccess = {
  listAgents: () => invoke('agent.inventory', {}),
  rescanAgents: () => invoke('agent.inventory', { rescan: true }),
  daemonOnline: async () => true,
};

function validateMessage({ value }: { value: unknown }): boolean {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<ChatMessage>;
  return typeof message.id === 'string' && typeof message.content === 'string'
    && (message.role === 'user' || message.role === 'assistant');
}

function transcriptStore(scope: string) {
  return createBrowserSessionStore({
    storage: localStorage, transcriptKey: `jenzi-chat:${scope}`, maxMessages: 60, maxBytes: 350_000, validateMessage,
  });
}

/** Keep the existing per-app transcript and replace its thread identity on New chat. */
export function useScopedThread(appId?: string): UseAssistantChats {
  const scope = appId ?? 'agent';
  const key = `jenzi-thread:${scope}`;
  const store = useMemo(() => transcriptStore(scope), [scope]);
  const [thread, setThread] = useState(() => {
    const id = readLocal<string>(key, '') || crypto.randomUUID();
    const messages = store.load({}).messages.map((message) =>
      message.runStatus === 'running' || message.runStatus === 'queued' ? { ...message, runStatus: 'canceled' as const } : message);
    return { id, messages };
  });
  const activeId = useRef(thread.id);
  const saved = useRef(thread.messages);
  const persist = useCallback((messages: ChatMessage[]) => {
    if (activeId.current !== thread.id) return;
    const settled = persistableMessages({ messages }, { includePendingUser: true });
    const legacy = new Set(thread.messages.filter((message) => message.role === 'assistant' && !message.runStatus).map(({ id }) => id));
    const keep = legacy.size ? new Set(settled) : null;
    const persistable = keep ? messages.filter((message) => legacy.has(message.id) || keep.has(message)) : settled;
    if (persistable.length === saved.current.length && persistable.every((message, index) => message === saved.current[index])) return;
    saved.current = persistable;
    writeLocal(key, thread.id);
    store.save({ state: { open: true, messages: persistable } });
  }, [key, store, thread]);
  const create = useCallback(async () => {
    const id = crypto.randomUUID();
    activeId.current = id;
    saved.current = [];
    store.save({ state: { open: true, messages: [] } });
    writeLocal(key, id);
    setThread({ id, messages: [] });
  }, [key, store]);
  const ensureConversationId = useCallback(async () => {
    writeLocal(key, thread.id);
    return thread.id;
  }, [key, thread.id]);
  return useMemo(() => ({
    conversations: [], activeId: thread.id, paneKey: thread.id, initialMessages: thread.messages,
    create, select: () => {}, remove: create, rename: async () => {},
    onMessagesChange: ({ messages }) => persist(messages),
    ensureConversationId, persistUserTurn: async () => {},
  }), [thread, create, persist, ensureConversationId]);
}

/** Bind scoped turns and workspace refreshes to Jini's fetch SSE transport. */
export function useScopedTransport({ appId, threadId, replyLength, onReply, onSettled }: {
  appId?: string; threadId: string | null; replyLength: string;
  onReply?: (reply: AgentReply) => void; onSettled?: () => void;
}) {
  return useMemo(() => createFetchSseTransport({
    endpoint: '/api/tools/call', agentId: 'jenzi',
    fetch: (url, request) => fetch(url, request), ids: () => crypto.randomUUID(),
    decode: decodeSseStream, maxHistoryMessages: 0, maxHistoryMessageChars: 0,
    requestBuilder({ input, message }) {
      if (!input.agentId || !Object.hasOwn(engineNames, input.agentId)) throw new Error('Choose an available engine.');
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
          id: appId, threadId, prompt, message, replyLength, previousReplyId, replyId: input.assistantMessageId,
          attachmentRefs: input.attachments?.map(({ path }) => path),
          selection: { agentId: input.agentId, model: input.context?.model, reasoning: input.context?.reasoning },
        } }),
      };
    },
    frameMapper({ frame }) {
      if (frame.event === 'agent') return { event: JSON.parse(frame.data) as AgentEvent };
      if (frame.event === 'workspace') {
        onReply?.({ text: '', workspace: JSON.parse(frame.data) as WorkspaceSnapshot });
        return {};
      }
      return mapJsonChatSseFrame({ frame, directiveEventName: 'directive', streamError: 'The engine failed.' });
    },
    copy: { noUserMessage: 'Enter a message.', missingBody: 'The agent response was empty.',
      requestFailed: ({ status }) => `The agent request failed (${status}).` },
  }, { onLifecycle: ({ phase }) => { if (phase === 'aborted' || !appId && phase === 'settled') onSettled?.(); } }),
  [appId, threadId, replyLength, onReply, onSettled]);
}
