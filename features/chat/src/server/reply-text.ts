// jini-first: glue — applies Jenzi's saved-message limit to a reply and says so in the chat.
import type { AgentEvent } from '@jini-ai/core/contracts/site/chat-core';
import { maxChatMessageChars, replyCutCode } from '../contract.ts';

/** One reply's text, for CLI and API-key engines alike. The first time text is dropped, the chat is told once. */
export function createReplyText(onEvent: (event: AgentEvent) => void) {
  let text = '';
  let cut = false;
  function add(chunk: string) {
    const delta = chunk.slice(0, maxChatMessageChars - text.length);
    text += delta;
    if (delta) onEvent({ kind: 'text', text: delta });
    if (cut || delta.length === chunk.length) return;
    cut = true;
    onEvent({ kind: 'status', code: replyCutCode,
      label: `This reply was cut here: it reached the ${maxChatMessageChars.toLocaleString('en-US')}-character limit.` });
  }
  return { add, text: () => text };
}
