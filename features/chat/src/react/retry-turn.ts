import { createContext } from 'react';
import type { ChatMessage } from '@jini-ai/chat/core';

/** A failed newest reply whose user message can be sent again. */
export type RetryTurn = { text: string; run: () => Promise<void> };

/** Shared between the dock pane, which owns `sendPrompt`, and the notice beside it. */
export const RetryTurnSlot = createContext<{
  turn: RetryTurn | null;
  publish: (turn: RetryTurn | null) => void;
} | null>(null);

function lastIndex(messages: readonly ChatMessage[], match: (message: ChatMessage) => boolean) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (match(messages[index])) return index;
  }
  return -1;
}

/** The user message to resend when the newest reply failed, else undefined. */
export function retryTurnText(messages: readonly ChatMessage[]): string | undefined {
  // A trailing notice without a run status is not a newer reply; only a status-bearing
  // assistant message can supersede the failed one.
  const reply = lastIndex(messages, ({ role, runStatus }) => role === 'assistant' && runStatus !== undefined);
  if (reply < 0 || messages[reply].runStatus !== 'failed') return undefined;
  const user = lastIndex(messages, ({ role }) => role === 'user');
  if (user < 0 || user > reply) return undefined;
  const text = messages[user].content?.trim();
  return text || undefined;
}
