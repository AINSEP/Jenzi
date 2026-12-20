import { ToolInputError, type AgentToolDefinition, type ToolRegistration } from '@jini-ai/core';
import type { ReadMemorySnapshot } from './memory-snapshot.ts';

export const memoryToolDefinition = {
  name: 'diagnostics.memory.get',
  description:
    'Read one desktop memory and CPU snapshot for Jenzi and its owned preview processes.\n' +
    'Use when: the user asks how much memory or CPU Jenzi or its running Metro/preview server processes are using on desktop.\n' +
    'Don\'t use when: reading server incident logs — use system_read_server_logs instead; checking incident capture/export status — use observability.status instead; inspecting web or phone preview runtime errors — use workspace.preview_status instead.\n' +
    'Arguments: None (empty object only).\n' +
    'Returns: MemorySnapshot { status ("available" | "unavailable"), sampleId, sampledAt, approximate, total: { memoryBytes, memoryMetric, cpuPercent, memoryWarning, cpuWarning }, groups: Array<{ appId, status, canStop, processes, memoryBytes, memoryMetric, cpuPercent, memoryWarning, cpuWarning }>, sharedPreviewIds }.\n' +
    'Side effects: None; read-only snapshot (throttled/cached) and does not stop or modify any process.\n' +
    'Fails when: extra arguments are passed or the request is aborted.\n' +
    'Keywords: memory usage, cpu snapshot, process diagnostics. Example requests: "How much RAM is Jenzi using right now?"; "Check CPU and memory usage for my running previews".',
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
