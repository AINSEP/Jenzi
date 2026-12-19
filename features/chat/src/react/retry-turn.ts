import type { ChatMessage } from '@jini-ai/chat/core';
import type { UseChatPaneResult } from '@jini-ai/chat/react/chat-pane';
import { createContext, useContext, useLayoutEffect, useRef } from 'react';

export type RetryTurn = { replyId: string; notStarted?: boolean; run: () => Promise<void> };
export const RetryTurnSlot = createContext<((turn: RetryTurn | null) => void) | null>(null);

const pendingKey = (appId: string | undefined, thread: string) => 'jenzi:unsent:' + (appId ?? 'agent') + ':' + thread;

// Store only a correlation ID in this tab. Never treat an arbitrary trailing
// user message as unsent: it could already own a run in another window.
export function recordPendingSave(appId: string | undefined, thread: string, messageId?: string, failedReplyId?: string) {
  try {
    if (messageId) sessionStorage.setItem(pendingKey(appId, thread), failedReplyId ? JSON.stringify({ messageId, failedReplyId }) : messageId);
    else sessionStorage.removeItem(pendingKey(appId, thread));
  } catch { /* The current composer still retains refused input. */ }
}

function pendingSave(pane: UseChatPaneResult, appId: string | undefined, thread: string | null) {
  const last = pane.conversation.messages.at(-1);
  if (!thread || last?.role !== 'user' || !last.content.trim()) return;
  try {
    const saved = sessionStorage.getItem(pendingKey(appId, thread));
    if (saved === last.id) {
      return { replyId: last.id, text: last.content, notStarted: true };
    }
    if (saved?.startsWith('{')) {
      const pending = JSON.parse(saved);
      if (pending.messageId === last.id && typeof pending.failedReplyId === 'string') {
        return { replyId: pending.failedReplyId as string, text: last.content, notStarted: false };
      }
    }
  } catch { /* Without proof, leave the transcript alone. */ }
}

/** Skip notices, but never cross another reply to find a user message. */
function candidate(messages: readonly ChatMessage[]) {
  let replyId: string | undefined;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role === 'user') {
      const text = message.content.trim();
      return replyId && text ? { replyId, text } : undefined;
    }
    if (message.runStatus === undefined) continue;
    if (replyId || message.runStatus !== 'failed') return undefined;
    replyId = message.id;
  }
  return undefined;
}

export function retryTurnText(messages: readonly ChatMessage[]) {
  return candidate(messages)?.text;
}

function ready(pane: UseChatPaneResult, thread: string | null) {
  const { composer, conversation } = pane;
  return thread && conversation.conversationId === thread && !conversation.isStreaming &&
    !conversation.sendError && !pane.sendBlocker && !pane.queuedMessages.length &&
    !pane.isUploadingAttachments && !composer.attachments.length && !composer.folders?.length;
}

type RetryScope = {
  appId?: string; thread: string | null; waitForSave: () => Promise<void>;
};
type RetryPane = UseChatPaneResult & { retryPrompt: (text: string, replyId: string) => Promise<void> };

/** The same guarded send as a fresh prompt, with the current runtime and no staged files. */
export function useRetryTurn(pane: RetryPane, { appId, thread, waitForSave }: RetryScope) {
  const publish = useContext(RetryTurnSlot);
  const latest = useRef<{ pane: RetryPane; waitForSave: RetryScope['waitForSave'] } | null>(null);
  useLayoutEffect(() => {
    latest.current = { pane, waitForSave };
    return () => { latest.current = null; };
  });
  // Jini already owns Retry for an in-memory refusal. Restore only the missing
  // offer after reopening a saved chat where the original controller is gone.
  const eligible = publish && ready(pane, thread);
  const pending = eligible ? pendingSave(pane, appId, thread) : undefined;
  const offer = pending ?? (eligible ? candidate(pane.conversation.messages) : undefined);
  const notStarted = !!pending?.notStarted;
  const { replyId, text } = offer ?? {};
  const { agentId, model, reasoning } = pane.selection;
  useLayoutEffect(() => {
    if (!publish || !text || !replyId) return;
    let active = true;
    let sending = false;
    publish({ replyId, notStarted, async run() {
      if (!active || sending) return;
      sending = true;
      try {
        await latest.current?.waitForSave();
        // Switching chat, changing selection or staging a file revokes this offer.
        if (!active || !latest.current) return;
        const current = latest.current.pane;
        const { draft } = current.composer;
        if (notStarted) await current.sendPrompt(text);
        else await current.retryPrompt(text, replyId);
        // Jini clears an unchanged draft on acceptance. Keep it without overwriting newer typing.
        const after = latest.current?.pane;
        if (draft && after?.conversation.conversationId === thread && after.composer.draft === draft) {
          after.composer.setDraft(draft);
        }
      } finally { sending = false; }
    } });
    return () => { active = false; publish(null); };
  }, [publish, appId, thread, replyId, text, notStarted, agentId, model, reasoning]);
}
