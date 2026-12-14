import type { AgentEvent } from '@jini-ai/chat/core';

type Terminal = { status: string; error?: string; events?: AgentEvent[] };

/**
 * The chat shows "This turn failed." unless the saved turn has a terminal status notice. A run the
 * host ended with a reason (for example "The engine made no progress for three minutes.") carries
 * that reason only in its end frame, so add it as the notice, with a retry hint.
 */
export function withFailureNotice({ status, error, events = [] }: Terminal): AgentEvent[] {
  if (status !== 'failed' || !error) return events;
  if (events.some(event => event.kind === 'status' && event.code === 'run_terminal')) return events;
  return [...events, { kind: 'status', code: 'run_terminal', label: error, detail: 'Try again, or ask for one smaller step at a time.' } as AgentEvent];
}
