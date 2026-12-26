// jini-first: glue — collects one Jenzi reply's text while passing each chunk on to the chat.
import type { AgentEvent } from '@jini-ai/core/contracts/site/chat-core';

/** One reply's text, for CLI and API-key engines alike. */
export function createReplyText(onEvent: (event: AgentEvent) => void) {
  let text = '';
  function add(chunk: string) {
    text += chunk;
    if (chunk) onEvent({ kind: 'text', text: chunk });
  }
  return { add, text: () => text };
}
