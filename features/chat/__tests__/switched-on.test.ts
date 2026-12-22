import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@jini-ai/chat/core';
import { switchedOn } from '../src/switched-on';

const use = (id: string, name: string, input: unknown): AgentEvent => ({ kind: 'tool_use', id, name, input });
const result = (toolUseId: string, isError: boolean): AgentEvent => ({ kind: 'tool_result', toolUseId, content: '', isError });

describe('plugins a reply switched on', () => {
  it('reports successful enable calls once, and no failed or other call', () => {
    expect(switchedOn([
      use('1', 'plugins.enable', { id: 'analytics' }), result('1', false),
      use('2', 'mcp__jini__execute_delegated_tool', { toolId: 'agent_plugins.enable', input: { id: 'design' } }), result('2', false),
      use('3', 'plugins.enable', { id: 'broken' }), result('3', true),
      use('4', 'plugins.disable', { id: 'other' }), result('4', false),
    ])).toEqual([{ family: 'plugins', id: 'analytics' }, { family: 'agent_plugins', id: 'design' }]);
  });
});
