// jini-first: glue — applies Jini's vendor key shapes to Jenzi's reply events.
import type { AgentEvent } from '@jini-ai/chat/core';
import { createStreamingRedactor } from '@jini-ai/core/redaction';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';

const keyHeader = /-----BEGIN ([A-Z ]*)PRIVATE KEY-----/g;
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
  // Jini's key block rule runs to the end of the text when there is no END line. A header that is only
  // mentioned (no END of its own, no key lines) is hidden from that rule and then put back.
  const marked = text.replace(keyHeader, (header: string, type: string, at: number) => {
    const after = text.slice(at + header.length);
    // Look for this block's END no further than the next BEGIN, so many headers stay quick.
    const next = after.indexOf('-----BEGIN ');
    const complete = after.slice(0, next === -1 ? after.length : next).includes(`-----END ${type}PRIVATE KEY-----`);
    return complete || keyFollows(after) ? header : header.replace('PRIVATE KEY', 'PRIVATE\0KEY');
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
