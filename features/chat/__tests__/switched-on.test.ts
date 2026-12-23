import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@jini-ai/chat/core';
import { isStillOn, switchedOn } from '../src/switched-on';

const use = (id: string, name: string, input: unknown): AgentEvent => ({ kind: 'tool_use', id, name, input });
const result = (toolUseId: string, isError: boolean, output: object = { changed: true }): AgentEvent =>
  ({ kind: 'tool_result', toolUseId, content: JSON.stringify(output), isError });

describe('plugins a reply switched on', () => {
  it('reports enable calls that switched one on, by name, and no failed, unchanged or other call', () => {
    expect(switchedOn([
      use('1', 'plugins.enable', { id: 'analytics' }), result('1', false, { changed: true, name: 'Analytics' }),
      use('2', 'mcp__jini__execute_delegated_tool', { toolId: 'agent_plugins.enable', input: { id: 'design' } }), result('2', false),
      use('3', 'plugins.enable', { id: 'broken' }), result('3', true),
      use('4', 'plugins.disable', { id: 'other' }), result('4', false),
      use('5', 'plugins.enable', { id: 'already' }), result('5', false, { changed: false, name: 'Already' }),
    ])).toEqual([{ family: 'plugins', id: 'analytics', name: 'Analytics' }, { family: 'agent_plugins', id: 'design', name: 'design' }]);
  });

  it('knows from either list whether a plugin is still on', () => {
    expect(isStillOn({ plugins: [{ id: 'a', enabled: true }] }, 'a')).toBe(true);
    expect(isStillOn([{ id: 'a', enabled: false }], 'a')).toBe(false);
    expect(isStillOn([], 'a')).toBe(false);
  });
});
