import { randomUUID } from 'node:crypto';
import { createAiTraceRecorder, type AiTraceRecorder, type AiTraceSink } from '@jini-ai/core/contracts/ai-trace';
import type { ObservabilityPort } from '@jini-ai/core/contracts/observability';
import { endOnce, startOperation } from '@jini-ai/core/errors/reporter';
import type { HostToolAttemptAudit } from '@jini-ai/daemon/host';

export type ChatTracing = {
  sink: AiTraceSink;
  observability: ObservabilityPort;
  exactSecrets: readonly string[];
  onFailure: (error: unknown) => void;
};

// Each attempt owns its tracker, including retries. The daemon reserves its ID during planning.
export function createTurnTrace(tracing: ChatTracing, signal: AbortSignal, model?: string, sessionId?: string, apiKey?: string) {
  const { sink, observability, exactSecrets, onFailure } = tracing;
  const tracker = startOperation({ observability, name: 'jenzi.chat' });
  let recorder: AiTraceRecorder | undefined;
  function safely(work: () => void) {
    try { work(); } catch (error) { onFailure(error); }
  }
  return {
    tracker,
    start(runId: string, agentId: string, input: string) {
      safely(() => {
        recorder = createAiTraceRecorder({ sink, runId, agentId }, {
          traceId: tracker.traceIds?.()?.traceId, provider: agentId, model, sessionId,
          // CI artifacts retain event metadata and counts without fixture payloads.
          capture: process.env.GITHUB_ACTIONS ? 'metadata' : sink.capture,
          exactSecrets: apiKey ? [...exactSecrets, apiKey] : exactSecrets, onSinkError: onFailure,
        });
        recorder.start({ input });
      });
    },
    observe(event: Record<string, unknown>) {
      safely(() => recorder?.observe(event));
    },
    async run<T>(work: () => Promise<T>, successful?: (result: T) => boolean) {
      let succeeded = false;
      try {
        const result = await tracker.run(work);
        succeeded = successful?.(result) ?? true;
        return result;
      } finally {
        const outcome = signal.aborted ? 'cancelled' : succeeded ? 'succeeded' : 'failed';
        safely(() => recorder?.finish({ outcome }));
        endOnce({ tracker, verdict: { outcome, failed: outcome === 'failed' } });
      }
    },
  };
}

export type TurnTrace = ReturnType<typeof createTurnTrace>;

// CLI streams may show only the MCP envelope. Record the actual delegated tools and discovery
// calls from the authenticated daemon's run-scoped audit, including refusals before execution.
export function traceToolAttempts(find: (runId: string) => TurnTrace | undefined, onSinkError: ChatTracing['onFailure']): HostToolAttemptAudit {
  return {
    newAttemptId: randomUUID, now: () => new Date().toISOString(), onSinkError,
    readErrorId: ({ result }) => result.errorId,
    sink: {
      async append({ runId, attemptId, phase, toolId }) {
        const trace = find(runId);
        if (phase === 'requested') trace?.observe({ type: 'tool_use', id: attemptId, name: toolId });
        else trace?.observe({ type: 'tool_result', toolUseId: attemptId, content: phase, isError: phase !== 'completed' });
      },
    },
  };
}
