import { currentSlowRunNotice } from '@jini-ai/chat/core';
import { expect, test } from 'vitest';
import { chatEvent } from '../src/server/chat-event.ts';
import { createReplyText } from '../src/server/reply-text.ts';

test('the quiet-engine notice reaches the chat, and engine setup lines do not', () => {
  const notice = chatEvent({ type: 'slow_running', detail: 'Still working' });
  expect(currentSlowRunNotice({ events: notice ? [notice] : [] })).toMatchObject({ data: { detail: 'Still working' } });
  expect(chatEvent({ type: 'raw', line: 'engine banner' })).toBeNull();
});

test('a long reply is kept whole', () => {
  const events: { kind: string }[] = [];
  const reply = createReplyText(event => events.push(event));
  reply.add('a'.repeat(100_000));
  reply.add('bc');
  expect(reply.text()).toHaveLength(100_002);
  expect(events.filter(event => event.kind === 'status')).toEqual([]);
});
