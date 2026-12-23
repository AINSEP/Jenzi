// jini-first: glue — applies Jini's vendor key shapes to Jenzi's reply events.
import type { AgentEvent } from '@jini-ai/chat/core';
import { createStreamingRedactor } from '@jini-ai/core/redaction';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';

// A header, and everything up to the next block or the end of the text.
const keyBlock = /(-----BEGIN ([A-Z ]*)PRIVATE KEY-----)([\s\S]*?)(?=-----BEGIN |$)/g;
// Where a line ends: a real break, an escaped one inside JSON, or the dashes of the next marker.
const lineEnd = /\r|\n|\\[rn]|-----/g;
// Indentation, code quoting and the line numbers that file-reading tools print.
const lineLead = /^(?:\s|\\t|["'`+,])*(?:\d+(?:\\t|[\t→|:]| {2})(?:\s|\\t|["'`+,])*)?/;
const keyField = /^(?:Proc-Type|DEK-Info|Version|Comment):/;
const keyRun = /^[A-Za-z0-9+/]{32}/;

/** Whether the first line that is not blank or a key header field starts with key material. */
function keyFollows(text: string): boolean {
  // One line at a time: a single pattern over all of them can take exponential time.
  for (let start = 0; ;) {
    lineEnd.lastIndex = start;
    const stop = lineEnd.exec(text);
    const line = text.slice(start, stop?.index).replace(lineLead, '');
    if (line && !keyField.test(line)) return keyRun.test(line);
    if (!stop || stop[0] === '-----') return false;
    start = stop.index + stop[0].length;
  }
}

// Vendor key shapes only: label and personal-data rules would blank ordinary code and preview addresses.
function clean(text: string): string {
  // Jini masks a complete block. With no END line it misses a key whose lines are numbered, so that is
  // masked here; a header that is only mentioned is hidden from Jini's rule and then put back.
  const marked = text.replace(keyBlock, (block: string, header: string, type: string, after: string) => {
    if (after.includes(`-----END ${type}PRIVATE KEY-----`)) return block;
    return keyFollows(after) ? '[REDACTED:private_key]' : header.replace('PRIVATE KEY', 'PRIVATE\0KEY') + after;
  });
  return redactSecretShapes({ text: marked, policy: { vendorOnly: true } }).text.replaceAll('PRIVATE\0KEY', 'PRIVATE KEY');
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
  const shown = JSON.stringify({ input: event.input, bridgeCall: event.bridgeCall },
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
