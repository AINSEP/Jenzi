import type { ChatMessage, ChatRunStatus } from '@jini-ai/chat/core';
import { expect, test } from 'vitest';
import { retryTurnText } from '../src/react/retry-turn.ts';

const user = (content: string) => ({ id: 'user-' + content, role: 'user', content }) as unknown as ChatMessage;
const reply = (runStatus: ChatRunStatus, content = 'Partial reply') =>
  ({ id: 'reply-' + runStatus, role: 'assistant', content, runStatus }) as unknown as ChatMessage;

test('a failed newest reply offers the user message before it', () => {
  expect(retryTurnText([user('Build the app'), reply('failed')])).toBe('Build the app');
});

test('only the failed newest reply is retryable', () => {
  expect(retryTurnText([user('Build the app'), reply('succeeded')])).toBeUndefined();
  expect(retryTurnText([user('Build the app'), reply('failed'), user('Keep going')])).toBeUndefined();
  expect(retryTurnText([user('Build the app'), reply('failed'), reply('succeeded')])).toBeUndefined();
});

test('a blank or missing user message is not offered', () => {
  expect(retryTurnText([user('   '), reply('failed')])).toBeUndefined();
  expect(retryTurnText([reply('failed')])).toBeUndefined();
  expect(retryTurnText([])).toBeUndefined();
});
