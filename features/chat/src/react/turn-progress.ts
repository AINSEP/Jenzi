import { deriveRunActivity, describeRunActivity, formatActivityClock, humanizeToolName, type ChatMessage } from '@jini-ai/chat/core';
import { interpolate } from '@jini-ai/core/text';
import { useCallback, useEffect, useState } from 'react';

export function elapsedTime(startedAt: number, now: number) {
  return formatActivityClock({ totalSeconds: (now - startedAt) / 1000 });
}

export function useElapsedTime(startedAt: number) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return elapsedTime(startedAt, now);
}

export function progressForTurn(message?: ChatMessage) {
  const events = message?.role === 'assistant' ? message.events ?? [] : [];
  const active = message?.role === 'assistant' && (message.runStatus === 'running' || message.runStatus === 'queued');
  let guides: string | undefined;
  const tools = new Map<string, string>();
  const recent: string[] = [];
  for (const event of events) {
    if (event.kind === 'status' && event.code === 'jenzi_guides') guides = event.label;
    if (!active) continue;
    if (event.kind === 'tool_use') tools.set(event.id, humanizeToolName({ name: event.name }, { input: event.input }));
    if (event.kind !== 'tool_result') continue;
    const name = tools.get(event.toolUseId);
    tools.delete(event.toolUseId);
    if (name && !event.isError && event.outcome !== 'unknown') recent.push(name);
  }
  const startedAt = active ? message.startedAt ?? message.createdAt : undefined;
  const step = !active ? undefined : message.runStatus === 'queued' ? 'Queued' : describeRunActivity({
    activity: deriveRunActivity({ events }).activity, clock: { seconds: 0, idleMs: 0 },
    // The host displays one clock for the whole turn, even while writing or retrying.
    t: (template, vars) => interpolate({ template, vars: { ...vars, time: '' } }).trim(),
  });
  return { guides, step, startedAt, recent: recent.slice(-3) };
}

export function useTurnProgress({ conversationId, initialMessages, onMessagesChange }: {
  conversationId?: string | null; initialMessages?: ChatMessage[]; onMessagesChange?: (messages: ChatMessage[]) => void;
}) {
  const [latest, setLatest] = useState(() => ({ conversationId, reply: initialMessages?.at(-1) }));
  const update = useCallback((messages: ChatMessage[]) => {
    const reply = messages.at(-1);
    setLatest(previous => previous.conversationId === conversationId && previous.reply === reply ? previous : { conversationId, reply });
    onMessagesChange?.(messages);
  }, [conversationId, onMessagesChange]);
  return { update, progress: progressForTurn(latest.conversationId === conversationId ? latest.reply : initialMessages?.at(-1)) };
}
