// jini-first: glue — applies Jini's vendor key shapes to Jenzi's reply events.
import { projectToolInput } from '@jenzi/chat/server';
import type { AgentEvent } from '@jini-ai/chat/core';
import { createStreamingRedactor } from '@jini-ai/core/redaction';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';

// Vendor key shapes only: label and personal-data rules would blank ordinary code and preview addresses.
function clean(text: string): string {
  return redactSecretShapes({ text, policy: { vendorOnly: true } }).text;
}

export function streamReplyText() {
  const redactor = createStreamingRedactor({ vendorKeys: true });
  let highSurrogate = '';
  return {
    push(delta: string) {
      const text = highSurrogate + delta;
      // Each event is persisted and displayed separately, so hold a split Unicode pair together.
      highSurrogate = /[\uD800-\uDBFF]$/.exec(text)?.[0] ?? '';
      return redactor.push(text.slice(0, text.length - highSurrogate.length));
    },
    flush() {
      return redactor.push(highSurrogate) + redactor.flush();
    },
  };
}

/** The tool has already received its real input; this event is only shown and saved. */
export function withoutToolSecrets(event: AgentEvent): AgentEvent {
  if (event.kind === 'tool_result') return { ...event, content: clean(event.content) };
  if (event.kind !== 'tool_use') return event;
  const shown = JSON.stringify({ input: projectToolInput(event.input), bridgeCall: projectToolInput(event.bridgeCall) },
    (_key, value: unknown) => typeof value === 'string' ? clean(value) : value);
  return { ...event, ...JSON.parse(shown) as Pick<typeof event, 'input' | 'bridgeCall'> };
}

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
