import { reportSafely } from '@jini-ai/chat/core/durable-runs/run-finalizer';
import { createAiTraceRecorder, type AiTraceRecorder, type AiTraceSink } from '@jini-ai/core/contracts/ai-trace';
import type { ObservabilityPort } from '@jini-ai/core/contracts/observability';
import { endOnce, startOperation } from '@jini-ai/core/errors/reporter';
import { fromThrown, type FailureRecord } from '@jini-ai/core/redaction';

import { projectChatPayload } from './chat-event-log.ts';

export type ChatTracing = {
  sink: AiTraceSink;
  observability: ObservabilityPort;
  exactSecrets: readonly string[];
  onFailure: (error: unknown) => void;
};

// Each attempt owns its tracker, including retries. The daemon reserves its ID during planning.
export function createTurnTrace(tracing: ChatTracing, signal: AbortSignal, model?: string, sessionId?: string, apiKey?: string) {
  const { sink, observability, exactSecrets, onFailure } = tracing;
  const secrets = apiKey ? [...exactSecrets, apiKey] : exactSecrets;
  const tracker = startOperation({ observability, name: 'jenzi.chat' });
  let recorder: AiTraceRecorder | undefined;
  const reportFailure = (error: unknown) => reportSafely({ report: () => onFailure(error) });
  function safely(work: () => void) {
    try { work(); } catch (error) { reportFailure(error); }
  }
  return {
    tracker,
    start(runId: string, agentId: string, input: string) {
      safely(() => {
        recorder = createAiTraceRecorder({ sink, runId, agentId }, {
          // Same trace as the host request (incident lookup by trace_id finds the run), plus Jini's parent link.
          traceId: tracker.traceIds?.()?.traceId, parentTrace: tracker.traceIds?.(), provider: agentId, model, sessionId,
          // CI artifacts retain event metadata and counts without fixture payloads.
          capture: process.env.GITHUB_ACTIONS ? 'metadata' : sink.capture,
          exactSecrets: secrets, onSinkError: reportFailure,
        });
        recorder.start({ input });
      });
    },
    observe(event: Record<string, unknown>) {
      safely(() => recorder?.observe(projectChatPayload(event)));
    },
    async run<T>(work: () => Promise<T>, successful?: (result: T) => boolean) {
      let failure: FailureRecord | undefined;
      let succeeded = false;
      try {
        const result = await tracker.run(work);
        succeeded = successful?.(result) ?? true;
        return result;
      } catch (error) {
        safely(() => {
          // Only the engines' attached failures carry a reason intended for the owner.
          if (error instanceof Error && 'failure' in error) failure = fromThrown({ error }, { exactSecrets: secrets });
        });
        throw error;
      } finally {
        const outcome = signal.aborted ? 'cancelled' : succeeded ? 'succeeded' : 'failed';
        safely(() => recorder?.finish({ outcome }, outcome === 'failed' ? { failure } : undefined));
        endOnce({ tracker, verdict: { outcome, failed: outcome === 'failed' } });
      }
    },
  };
}

export type TurnTrace = ReturnType<typeof createTurnTrace>;
