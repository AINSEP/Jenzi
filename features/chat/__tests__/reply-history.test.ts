import { expect, test } from 'vitest';
import type { ChatMessage, StartRunInput } from '@jini-ai/chat/core';
import { replyHistory } from '../src/react/hooks.ts';
import { maxChatMessageChars } from '../src/contract.ts';

const turn = (index: number, size = 0): ChatMessage[] => [
  { id: 'u' + index, role: 'user', content: `question ${index} ${'q'.repeat(size)}`, createdAt: index },
  { id: 'a' + index, role: 'assistant', content: `answer ${index}`, createdAt: index, runStatus: 'succeeded' },
];
const input = (history: ChatMessage[]) => ({ history: [...history, { id: 'now', role: 'user', content: 'now', createdAt: 999 }] }) as unknown as StartRunInput;

test('a long chat of short messages keeps all of them, not only the last few', () => {
  const { prompt, omittedMessages, historyOmitted } = replyHistory(input(Array.from({ length: 30 }, (_, i) => turn(i)).flat()), 'now');
  expect(prompt).toMatch(/question 0\b/);
  expect(prompt).toMatch(/question 29\b/);
  expect(omittedMessages).toBe(0);
  expect(historyOmitted).toBe(false);
});

test('when older messages do not fit, the newest are kept and the engine is told how many were left out', () => {
  const { prompt, omittedMessages, historyOmitted } = replyHistory(input(Array.from({ length: 60 }, (_, i) => turn(i, 1500)).flat()), 'now');
  expect(prompt.length).toBeLessThanOrEqual(maxChatMessageChars);
  expect(prompt).toContain('answer 59');
  expect(prompt).not.toMatch(/question 0\b/);
  expect(omittedMessages).toBeGreaterThan(0);
  expect(prompt).toContain(String(omittedMessages));
  expect(prompt.endsWith('Current request:\nnow')).toBe(true);
  // Part of the history still went; the flag is for none of it fitting.
  expect(historyOmitted).toBe(false);
});

test('a message with no room beside it goes alone and says so', () => {
  const message = 'x'.repeat(maxChatMessageChars - 10);
  const { prompt, historyOmitted } = replyHistory(input(turn(0, 2000)), message);
  expect(prompt).toBe(message);
  expect(historyOmitted).toBe(true);
});
