// jini-first: glue — applies Jini's vendor key shapes to Jenzi's reply events.
import type { AgentEvent } from '@jini-ai/chat/core';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';

// Vendor key shapes only: label and personal-data rules would blank ordinary code and preview addresses.
const clean = (text: string) => redactSecretShapes({ text, policy: { vendorOnly: true } }).text;

export const withoutResultSecrets = (event: AgentEvent): AgentEvent =>
  event.kind === 'tool_result' ? { ...event, content: clean(event.content) } : event;

/**
 * Redacts keys that arrived split over several saved text or thinking pieces. One event is returned per
 * input event; a run containing a key keeps its whole redacted text in its first piece.
 */
export function withoutReplySecrets(events: AgentEvent[]): AgentEvent[] {
  const saved = [...events];
  let pieces: number[] = [];
  let kind: 'text' | 'thinking' | undefined;
  function close() {
    const joined = pieces.map(index => (saved[index] as { text: string }).text).join('');
    const redacted = clean(joined);
    if (redacted !== joined) {
      pieces.forEach((index, position) => {
        saved[index] = { ...saved[index], text: position ? '' : redacted } as AgentEvent;
      });
    }
    pieces = [];
  }
  events.forEach((event, index) => {
    if (event.kind === 'status') return;
    const next = event.kind === 'text' || event.kind === 'thinking' ? event.kind : undefined;
    if (next !== kind) close();
    kind = next;
    if (next) pieces.push(index);
  });
  close();
  return saved;
}
