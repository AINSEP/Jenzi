import { buildTranscript, type ChatMessage, type StartRunInput } from '@jini-ai/chat/core';

// Earlier chat that travels with a message. Every engine takes this much beside a normal request.
const historyBudgetChars = 24_000;
const historyMessageChars = 1600;

/** The newest earlier messages that fit, and how many older ones did not. */
function fittingHistory(messages: ChatMessage[], budget: number) {
  let start = messages.length;
  for (let used = 0; start > 0; start--) {
    used += Math.min(messages[start - 1]!.content.length, historyMessageChars);
    if (used > budget) break;
  }
  const build = () => start < messages.length ? buildTranscript({ history: messages.slice(start) },
    { maxMessageChars: historyMessageChars, omittedEarlierMessages: start }) : '';
  let context = build();
  while (context && context.length > budget) { start++; context = build(); }
  return { context, omittedMessages: start };
}

export function replyHistory({ history, continueAfterAssistantId }: StartRunInput, message: string) {
  const lastUserIndex = history.map(({ role }) => role).lastIndexOf('user');
  const previous = history[lastUserIndex - 1];
  const previousReplyId = previous?.role === 'assistant' && previous.runStatus === 'succeeded' ? previous.id : undefined;
  // An explicit queue continuation starts a fresh Jenzi turn after the interrupted reply.
  const interrupted = continueAfterAssistantId ? history.findIndex(item => item.id === continueAfterAssistantId) : -1;
  const recent = history.slice(0, lastUserIndex).filter((item, index) =>
    (item.role === 'user' && index + 1 !== interrupted)
    || (item.role !== 'user' && item.content && item.runStatus !== 'failed' && item.runStatus !== 'canceled'));
  const request = (context: string) => context ? `${context}\n\nCurrent request:\n${message}` : message;
  const { context, omittedMessages } = fittingHistory(recent, historyBudgetChars);
  const historyOmitted = !context && recent.length > 0;
  return { prompt: request(context), previousReplyId, historyOmitted, omittedMessages };
}
