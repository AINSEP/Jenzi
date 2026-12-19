import { expect, test } from 'vitest';
import type { AgentEvent, ChatMessage } from '@jini-ai/chat/core';
import { progressForTurn } from '../src/react/turn-progress.ts';

const reply: ChatMessage = { id: 'reply', role: 'assistant', content: '', runStatus: 'running', startedAt: 1000 };
const tool = (id: string, name: string): AgentEvent => ({ kind: 'tool_use', id, name, input: {} });
const result = (toolUseId: string, isError = false): AgentEvent => ({ kind: 'tool_result', toolUseId, isError, content: 'private result' });

test('a running turn adds no live status to the header: Jini shows it inline under the latest message, as in Tovu', () => {
  const events = [tool('1', 'workspace.read'), result('1'), tool('2', 'design.add')];
  const progress = progressForTurn({ ...reply, events });
  expect(Object.keys(progress)).toEqual(['guides']);
});

test('guide labels follow this reply only and never expose tool output or a previous turn', () => {
  const events: AgentEvent[] = [{ kind: 'status', code: 'jenzi_guides', label: 'how-jenzi-works · expo-rn' }, result('1')];
  expect(progressForTurn({ ...reply, events }).guides).toBe('how-jenzi-works · expo-rn');
  expect(progressForTurn(reply).guides).toBeUndefined();
  expect(progressForTurn({ ...reply, role: 'user', events }).guides).toBeUndefined();
});
