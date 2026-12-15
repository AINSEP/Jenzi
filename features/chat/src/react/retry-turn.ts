import type { ChatMessage } from '@jini-ai/chat/core';
import type { UseChatPaneResult } from '@jini-ai/chat/react/chat-pane';
import { createContext, useContext, useLayoutEffect, useRef } from 'react';

export type RetryTurn = { replyId: string; run: () => Promise<void> };
export const RetryTurnSlot = createContext<((turn: RetryTurn | null) => void) | null>(null);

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

/** The same guarded send as a fresh prompt, with the current runtime and no staged files. */
export function useRetryTurn(pane: UseChatPaneResult, { appId, thread, waitForSave }: RetryScope) {
  const publish = useContext(RetryTurnSlot);
  const latest = useRef<{ pane: UseChatPaneResult; waitForSave: RetryScope['waitForSave'] } | null>(null);
  useLayoutEffect(() => {
    latest.current = { pane, waitForSave };
    return () => { latest.current = null; };
  });
  const offer = publish && ready(pane, thread) ? candidate(pane.conversation.messages) : undefined;
  const { replyId, text } = offer ?? {};
  const { agentId, model, reasoning } = pane.selection;
  useLayoutEffect(() => {
    if (!publish || !text || !replyId) return;
    let active = true;
    let sending = false;
    publish({ replyId, async run() {
      if (!active || sending) return;
      sending = true;
      try {
        await latest.current?.waitForSave();
        // Switching chat, changing selection or staging a file revokes this offer.
        if (!active || !latest.current) return;
        const current = latest.current.pane;
        const { draft } = current.composer;
        await current.sendPrompt(text);
        // Jini clears an unchanged draft on acceptance. Keep it without overwriting newer typing.
        const after = latest.current?.pane;
        if (draft && after?.conversation.conversationId === thread && after.composer.draft === draft) {
          after.composer.setDraft(draft);
        }
      } finally { sending = false; }
    } });
    return () => { active = false; publish(null); };
  }, [publish, appId, thread, replyId, text, agentId, model, reasoning]);
}
