/** The chat a tab with no remembered one should open. A running reply is left to the tab that
 * holds it, so two tabs never reattach to one run on their own. */
export async function newestIdleChat(port: {
  listConversations: () => Promise<{ id: string; updatedAt: number }[]>;
  loadMessages: (input: { conversationId: string }) => Promise<{ runStatus?: string }[]>;
}): Promise<string | null> {
  const newest = (await port.listConversations()).reduce<{ id: string; updatedAt: number } | undefined>(
    (best, chat) => !best || chat.updatedAt > best.updatedAt ? chat : best, undefined);
  if (!newest) return null;
  const messages = await port.loadMessages({ conversationId: newest.id });
  return messages.some(({ runStatus }) => runStatus === 'queued' || runStatus === 'running') ? null : newest.id;
}
