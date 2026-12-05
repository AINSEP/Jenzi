import { useCallback, useEffect, useMemo, useState } from 'react';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { createBrowserSessionStore } from '@jini-ai/chat/browser/session-store';
import { buildTranscript, type ChatMessage } from '@jini-ai/chat/core';
import type { ChatPaneAgentSelection } from '@jini-ai/chat/react';
import { createFetchSseTransport, mapJsonChatSseFrame } from '@jini-ai/chat/transports/fetch-sse';
import { engineNames, type AgentInventory, type AgentReply, type Invoke, type WorkspaceSnapshot } from '../../shared/contracts';

const storageKey = 'jenzi-engine-selection';

function readSelection(): ChatPaneAgentSelection {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (stored && Object.hasOwn(engineNames, stored.agentId)) return stored;
  } catch { /* The picker can work without persisted settings. */ }
  return { agentId: 'claude' };
}

function validateMessage({ value }: { value: unknown }): boolean {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<ChatMessage>;
  return typeof message.id === 'string' && typeof message.content === 'string'
    && (message.role === 'user' || message.role === 'assistant');
}

/** Bind Jini's picker, scoped transcript, and SSE transport to the shell. */
export function useAgentChat({ invoke, appId, onReply, onSettled }: {
  invoke: Invoke; appId?: string; onReply?: (reply: AgentReply) => void; onSettled?: () => void;
}) {
  const [agents, setAgents] = useState<AgentInventory[]>([]);
  const [selection, setSelection] = useState(readSelection);
  const [scanning, setScanning] = useState(true);
  const [inventoryError, setInventoryError] = useState('');
  const [scan, setScan] = useState(0);
  const historyStore = useMemo(() => createBrowserSessionStore({
    storage: localStorage, transcriptKey: `jenzi-chat:${appId ?? 'agent'}`,
    maxMessages: 60, maxBytes: 350_000, validateMessage,
  }), [appId]);
  const [initialMessages] = useState(() => historyStore.load({}).messages.map((message) =>
    message.runStatus === 'running' || message.runStatus === 'queued' ? { ...message, runStatus: 'canceled' as const } : message));
  const onMessagesChange = useCallback((messages: ChatMessage[]) => {
    historyStore.save({ state: { open: true, messages } });
  }, [historyStore]);

  useEffect(() => {
    const controller = new AbortController();
    setScanning(true);
    setInventoryError('');
    void invoke('agent.inventory', { rescan: scan > 0 }, controller.signal).then((result) => {
      if (!controller.signal.aborted) setAgents(result);
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setInventoryError(error.message);
    }).finally(() => { if (!controller.signal.aborted) setScanning(false); });
    return () => controller.abort();
  }, [invoke, scan]);

  const onSelectionChange = useCallback((next: ChatPaneAgentSelection) => {
    setSelection(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); }
    catch { /* The selection still applies to this pane. */ }
  }, []);

  const transport = useMemo(() => createFetchSseTransport({
    endpoint: '/api/tools/call', agentId: 'jenzi',
    fetch: (url, request) => fetch(url, request), ids: () => crypto.randomUUID(),
    decode: decodeSseStream, maxHistoryMessages: 0, maxHistoryMessageChars: 0,
    requestBuilder({ input }) {
      if (!input.agentId || !Object.hasOwn(engineNames, input.agentId)) throw new Error('Choose an available engine.');
      const history = input.history.filter((message) => message.role === 'user'
        || (message.content && message.runStatus !== 'failed' && message.runStatus !== 'canceled')).slice(-12);
      const prompt = buildTranscript({ history }, { maxMessageChars: 1600 });
      return {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ tool: 'agent.reply', input: {
          id: appId, prompt, selection: { agentId: input.agentId, model: input.context?.model, reasoning: input.context?.reasoning },
        } }),
      };
    },
    frameMapper({ frame }) {
      if (frame.event === 'workspace') {
        onReply?.({ text: '', workspace: JSON.parse(frame.data) as WorkspaceSnapshot });
        return {};
      }
      return mapJsonChatSseFrame({ frame, directiveEventName: 'directive', streamError: 'The engine failed.' });
    },
    copy: { noUserMessage: 'Enter a message.', missingBody: 'The agent response was empty.',
      requestFailed: ({ status }) => `The agent request failed (${status}).` },
  }, { onLifecycle: ({ phase }) => { if (phase === 'aborted') onSettled?.(); } }), [appId, onReply, onSettled]);

  return { transport, agents, selection, onSelectionChange, scanning, inventoryError, initialMessages, onMessagesChange,
    rescan: () => setScan((count) => count + 1) };
}
