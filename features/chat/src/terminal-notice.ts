import type { AgentEvent, ChatMessage } from '@jini-ai/chat/core';

type Terminal = { status: string; error?: string; events?: AgentEvent[] };
const retry = 'Try again, or ask for one smaller step at a time.';

/**
 * The chat shows "This turn failed." unless the saved turn has a terminal status notice. A run the
 * host ended with a reason (for example "The engine made no progress for three minutes.") carries
 * that reason only in its end frame, so add it as the notice, with a retry hint.
 */
export function withFailureNotice({ status, error, events = [] }: Terminal): AgentEvent[] {
  if (status !== 'failed' || !error) return events;
  if (events.some(event => event.kind === 'status' && event.code === 'run_terminal')) return events;
  return [...events, { kind: 'status', code: 'run_terminal', label: error, detail: retry }];
}

/** A provider can already have reported a reason without recovery advice. Keep its receipt intact. */
export function failureForDisplay(message: ChatMessage): ChatMessage {
  if (message.runStatus !== 'failed') return message;
  const events = message.events ?? [];
  const notice = events.filter(event => event.kind === 'status' && event.code === 'run_terminal').at(-1);
  if (notice?.kind !== 'status') {
    const reason = events.filter(event => event.kind === 'status' && /failed|stopped|could not|not logged in/i.test(event.label)).at(-1);
    const error = reason?.kind === 'status' ? [reason.label, reason.detail].filter(Boolean).join(' ') : 'This turn failed.';
    return { ...message, events: withFailureNotice({ status: 'failed', events, error }) };
  }
  if (/try again/i.test([notice.label, notice.detail].join(' '))) return message;
  const detail = [notice.detail, retry].filter(Boolean).join(' ');
  return { ...message, events: events.map(event => event === notice ? { ...notice, detail } : event) };
}
