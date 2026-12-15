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
  expect(retryTurnText([user('Build the app'), reply('failed'), reply('queued')])).toBeUndefined();
  expect(retryTurnText([user('Build the app'), reply('failed'), reply('running')])).toBeUndefined();
  expect(retryTurnText([user('Build the app'), reply('failed'), reply('canceled')])).toBeUndefined();
});

test('retry never borrows the user message of a different turn', () => {
  expect(retryTurnText([user('First'), reply('succeeded'), reply('failed')])).toBeUndefined();
  expect(retryTurnText([user('First'), reply('succeeded'), user('Second'), reply('failed')])).toBe('Second');
});

test('a trailing status-less notice does not hide the failed reply', () => {
  const notice = { id: 'notice', role: 'assistant', content: 'The shell restarted.' } as unknown as ChatMessage;
  expect(retryTurnText([user('Build the app'), reply('failed'), notice])).toBe('Build the app');
});

test('a blank or missing user message is not offered', () => {
  expect(retryTurnText([user('   '), reply('failed')])).toBeUndefined();
  expect(retryTurnText([reply('failed')])).toBeUndefined();
  expect(retryTurnText([])).toBeUndefined();
});
