import { currentSlowRunNotice } from '@jini-ai/chat/core';
import { expect, test } from 'vitest';
import { maxChatMessageChars } from '../src/contract.ts';
import { chatEvent } from '../src/server/chat-event.ts';
import { createReplyText } from '../src/server/reply-text.ts';

test('the quiet-engine notice reaches the chat, and engine setup lines do not', () => {
  const notice = chatEvent({ type: 'slow_running', detail: 'Still working' });
  expect(currentSlowRunNotice({ events: notice ? [notice] : [] })).toMatchObject({ data: { detail: 'Still working' } });
  expect(chatEvent({ type: 'raw', line: 'engine banner' })).toBeNull();
});

test('a reply cut at the saved limit says so once', () => {
  const events: { kind: string }[] = [];
  const reply = createReplyText(event => events.push(event));
  reply.add('a'.repeat(maxChatMessageChars - 1));
  reply.add('bc');
  reply.add('d');
  expect(reply.text()).toHaveLength(maxChatMessageChars);
  expect(events.filter(event => event.kind === 'status')).toEqual([expect.objectContaining({ code: 'jenzi_reply_cut' })]);
});
