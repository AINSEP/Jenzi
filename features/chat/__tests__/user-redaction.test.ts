import { redactUserText } from '@jini-ai/chat/core';
import { expect, test } from 'vitest';

test('chat masks a long letters-only labeled credential and preserves short prose', () => {
  expect(redactUserText({ text: 'token: abcdefghijklmnop' }).secretRedacted).toBe(true);
  expect(redactUserText({ text: 'session: blue' }).text).toBe('session: blue');
});
