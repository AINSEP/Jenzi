import { ToolInputError, type AgentToolDefinition, type ToolRegistration } from '@jini-ai/core';
import type { ReadMemorySnapshot } from './memory-snapshot.ts';

export const memoryToolDefinition = {
  name: 'diagnostics.memory.get',
  description: 'Read one desktop memory and CPU snapshot for Jenzi and its owned preview processes. Desktop only. Does not stop anything.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  sideEffects: 'none',
} as const satisfies Pick<AgentToolDefinition, 'name' | 'description' | 'inputSchema' | 'sideEffects'>;

export function bindMemoryReadTool(read: ReadMemorySnapshot, scopeOf: (run: { runId: string }) =>
  { onToolActivity?: () => void } | null, principalId: string): ToolRegistration {
  const { name, description, inputSchema, sideEffects } = memoryToolDefinition;
  return {
    descriptor: { id: name, description, inputSchema, sideEffects, readOnly: true, requiresConfirmation: false },
    policy: { authorize: ({ run, principal }) =>
      principal.id === principalId && scopeOf({ runId: run.id }) ? 'allow' : 'deny' },
    async handler({ signal, run, principal }) {
      signal.throwIfAborted();
      const scope = principal.id === principalId ? scopeOf({ runId: run.id }) : null;
      if (!scope) throw new ToolInputError({ message: 'No active Jenzi chat.' });
      scope.onToolActivity?.();
      return read();
    },
  };
}
