// jini-first: glue — a Jenzi tab must leave the newest chat to its owner when a reply is active.
import { pickNewestIdleConversation, type AssistantChatsPort } from '@jini-ai/chat/react';

/** A fresh tab stays blank if the newest chat is busy, leaving its run to the tab that owns it. */
export async function newestIdleChat(port: Pick<AssistantChatsPort, 'listConversations' | 'loadMessages'>) {
  const id = pickNewestIdleConversation({ conversations: await port.listConversations({}, {}) });
  if (id === null) return null;
  const messages = await port.loadMessages({ conversationId: id }, {});
  return messages.some(({ runStatus }) => runStatus === 'queued' || runStatus === 'running') ? null : id;
}
