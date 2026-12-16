import type { ChatMessage } from '@jini-ai/chat/core';
import { useCallback, useState } from 'react';

/** Only the guides live in the header. The running step and clock are Jini's inline line under the latest message, as in Tovu. */
export function progressForTurn(message?: ChatMessage) {
  const events = message?.role === 'assistant' ? message.events ?? [] : [];
  let guides: string | undefined;
  for (const event of events) if (event.kind === 'status' && event.code === 'jenzi_guides') guides = event.label;
  return { guides };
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
