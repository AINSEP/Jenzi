import { currentSlowRunNotice } from '@jini-ai/chat/core';
import { expect, test } from 'vitest';
import { chatEvent } from '../src/server/chat-event.ts';

test('the quiet-engine notice reaches the chat, and engine setup lines do not', () => {
  const notice = chatEvent({ type: 'slow_running', detail: 'Still working' });
  expect(currentSlowRunNotice({ events: notice ? [notice] : [] })).toMatchObject({ data: { detail: 'Still working' } });
  expect(chatEvent({ type: 'raw', line: 'engine banner' })).toBeNull();
});
