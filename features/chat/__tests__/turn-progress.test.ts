import { expect, test } from 'vitest';
import type { AgentEvent, ChatMessage } from '@jini-ai/chat/core';
import { elapsedTime, progressForTurn } from '../src/react/turn-progress.ts';

const reply: ChatMessage = { id: 'reply', role: 'assistant', content: '', runStatus: 'running', startedAt: 1000 };
const tool = (id: string, name: string): AgentEvent => ({ kind: 'tool_use', id, name, input: {} });
const result = (toolUseId: string, isError = false): AgentEvent => ({ kind: 'tool_result', toolUseId, isError, content: 'private result' });

test('elapsed time follows the turn through tool changes and keeps only recent successful steps', () => {
  const events = [tool('1', 'workspace.read'), result('1'), tool('2', 'design.add'), result('2'),
    tool('3', 'design.move'), result('3'), tool('4', 'design.save'), result('4'), tool('5', 'shipping.push'), result('5', true)];
  const before = progressForTurn({ ...reply, events });
  expect(elapsedTime(before.startedAt!, 70_000)).toBe('1 m 9 s');
  const during = progressForTurn({ ...reply, events: [...events, tool('6', 'design.image.add')] });
  expect(elapsedTime(during.startedAt!, 81_000)).toBe('1 m 20 s');
  expect(during.step).toMatch(/Design Image Add/);
  expect(during.recent).toEqual(['Design Add', 'Design Move', 'Design Save']);
  expect(progressForTurn({ ...reply, runStatus: 'succeeded', events }).startedAt).toBeUndefined();
});

test('guide labels follow this reply only and never expose tool output or a previous turn', () => {
  const events: AgentEvent[] = [{ kind: 'status', code: 'jenzi_guides', label: 'how-jenzi-works · expo-rn' }, result('1')];
  expect(progressForTurn({ ...reply, events }).guides).toBe('how-jenzi-works · expo-rn');
  expect(progressForTurn(reply).guides).toBeUndefined();
  expect(progressForTurn({ ...reply, role: 'user', events }).guides).toBeUndefined();
});
