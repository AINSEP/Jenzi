// jini-first: glue — applies Jini's vendor key shapes to Jenzi's reply events.
import type { AgentEvent } from '@jini-ai/chat/core';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';

const keyHeader = /-----BEGIN ([A-Z ]*)PRIVATE KEY-----/g;
// Key material right after a header: a long base64 run, past line breaks, code quoting and encryption headers.
const keyLines = /^(?:\s|\\[rnt]|["'`+,])*(?:(?:Proc-Type|DEK-Info|Version|Comment):[^\r\n\\]*(?:\s|\\[rn])+)*[A-Za-z0-9+/]{32}/;

// Vendor key shapes only: label and personal-data rules would blank ordinary code and preview addresses.
function clean(text: string): string {
  // Jini's key block rule runs to the end of the text when there is no END line. A header that is only
  // mentioned (no END of its own, no key lines) is hidden from that rule and then put back.
  const marked = text.replace(keyHeader, (header: string, type: string, at: number) => {
    const after = text.slice(at + header.length);
    const end = after.indexOf(`-----END ${type}PRIVATE KEY-----`);
    const next = after.indexOf('-----BEGIN ');
    const complete = end !== -1 && (next === -1 || end < next);
    return complete || keyLines.test(after) ? header : header.replace('PRIVATE KEY', 'PRIVATE\0KEY');
  });
  return redactSecretShapes({ text: marked, policy: { vendorOnly: true } }).text.replaceAll('PRIVATE\0KEY', 'PRIVATE KEY');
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
