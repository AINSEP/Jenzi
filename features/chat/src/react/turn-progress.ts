import type { ChatMessage } from '@jini-ai/chat/core';
import { useCallback, useState } from 'react';

// The guides Jenzi ships or pins, by the names their plugin manifests show.
const names: Record<string, string> = {
  'how-jenzi-works': 'How Jenzi works', 'software-engineering': 'Software engineering', react: 'React',
  'expo-rn': 'Expo and React Native', 'design-taste': 'Design taste', 'ui-ux-design': 'UI and UX design',
  database: 'Database', operations: 'Operations', 'ai-engineering': 'AI engineering', github: 'GitHub',
  'cloudflare-pages': 'Cloudflare Pages',
};

/** The saved status line carries plugin ids; a person reads their names. An unknown id stays as it is. */
export const guideNames = (label: string) => label.split(' · ').map(id => ({ id, name: names[id] ?? id }));

/** Only the guides are Jenzi's to show. Jini displays the current step and its own clock inline. */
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
  const reply = latest.conversationId === conversationId ? latest.reply : initialMessages?.at(-1);
  const activeReply = reply?.role === 'assistant' && reply.endedAt === undefined &&
    (reply.runStatus === 'queued' || reply.runStatus === 'running') ? reply : undefined;
  return { update, progress: progressForTurn(reply), activeReply };
}
