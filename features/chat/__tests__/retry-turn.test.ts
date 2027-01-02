import type { ChatMessage, ChatRunStatus } from '@jini-ai/chat/core';
import { expect, test } from 'vitest';
import { retryCandidate } from '../src/react/retry-turn.ts';

const user = (content: string) => ({ id: 'user-' + content, role: 'user', content }) as unknown as ChatMessage;
const reply = (runStatus: ChatRunStatus, content = 'Partial reply') =>
  ({ id: 'reply-' + runStatus, role: 'assistant', content, runStatus }) as unknown as ChatMessage;

test('a failed newest reply offers the user message before it', () => {
  expect(retryCandidate([user('Build the app'), reply('failed')])).toEqual({ replyId: 'reply-failed', text: 'Build the app' });
});

test('only the failed newest reply is retryable', () => {
  expect(retryCandidate([user('Build the app'), reply('succeeded')])).toBeUndefined();
  expect(retryCandidate([user('Build the app'), reply('failed'), user('Keep going')])).toBeUndefined();
  expect(retryCandidate([user('Build the app'), reply('failed'), reply('succeeded')])).toBeUndefined();
  expect(retryCandidate([user('Build the app'), reply('failed'), reply('queued')])).toBeUndefined();
  expect(retryCandidate([user('Build the app'), reply('failed'), reply('running')])).toBeUndefined();
  expect(retryCandidate([user('Build the app'), reply('failed'), reply('canceled')])).toBeUndefined();
});

test('retry never borrows the user message of a different turn', () => {
  expect(retryCandidate([user('First'), reply('succeeded'), reply('failed')])).toBeUndefined();
  expect(retryCandidate([user('First'), reply('succeeded'), user('Second'), reply('failed')])).toEqual({ replyId: 'reply-failed', text: 'Second' });
});

test('a trailing status-less notice does not hide the failed reply', () => {
  const notice = { id: 'notice', role: 'assistant', content: 'The shell restarted.' } as unknown as ChatMessage;
  expect(retryCandidate([user('Build the app'), reply('failed'), notice])).toEqual({ replyId: 'reply-failed', text: 'Build the app' });
});

test('a blank or missing user message is not offered', () => {
  expect(retryCandidate([user('   '), reply('failed')])).toBeUndefined();
  expect(retryCandidate([reply('failed')])).toBeUndefined();
  expect(retryCandidate([])).toBeUndefined();
});
