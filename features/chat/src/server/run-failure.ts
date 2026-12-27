// jini-first: glue — keeps Jini's typed run failure on the error Jenzi reports for one reply.
import { redactSecrets } from '@jini-ai/core';
import { describeChildExit, type FailureRecord } from '@jini-ai/core/redaction';

/** The daemon puts `failure` on a run's `error` and `end` events. Later facts win. */
export function mergeRunFailure(previous: FailureRecord | undefined, event: { kind: string; payload: unknown }) {
  if (event.kind !== 'error' && event.kind !== 'end') return previous;
  const payload = event.payload as { failure?: FailureRecord; error?: { code: string; message: string } } | undefined;
  const refusal = payload?.error;
  // Jini supplies the capability names in its message as well as in error.details.keys.
  const next = refusal?.code === 'NATIVE_TOOL_APPROVAL_REQUIRED'
    ? { code: refusal.code, vendorMessage: refusal.message }
    : payload?.failure;
  return next ? { ...previous, ...next } : previous;
}

/** The CLI's own error line and what follows it: a usage limit often names its reset time on the next line. */
export function cliErrorText(stderr: string) {
  const lines = stderr.split('\n');
  const fromEnd = [...lines].reverse().findIndex(line => /^Error:|Operation not permitted|Not logged in/i.test(line.trim()));
  return fromEnd < 0 ? undefined : lines.slice(lines.length - 1 - fromEnd).join('\n');
}

export function nativeRunError({ failure, stderr }: { failure: string; stderr: string }, opencodeCredential?: string) {
  const cliError = cliErrorText(stderr);
  const input = cliError && (!failure || failure.startsWith('Agent exited')) ? cliError : failure || stderr.trim();
  // The SubQ key is scoped to this launch, so make it an exact redaction
  // secret too: a CLI error must never echo it into a report or trace.
  const detail = redactSecrets({ input }, opencodeCredential ? { exactSecrets: [opencodeCredential] } : undefined)
    .replace(/https?:\/\/[^\s"'<>]+/g, '[redacted URL]').trim();
  return detail.length > 700 ? detail.slice(0, 700) + '\n[Cut here. The rest is not shown.]' : detail;
}

/** With no error text to quote, say how the program ended. A code such as AGENT_EXIT_1 tells a person nothing. */
export function noReplyCause(failure: FailureRecord | undefined) {
  if (failure?.exitCode === undefined && !failure?.signal) return undefined;
  return `No reply. The program ${describeChildExit(failure)}.`;
}

/** `cause` is the already redacted text. The raw vendor message and stderr are not carried on. */
export function replyError(message: string, failure: FailureRecord | undefined, cause: string | undefined) {
  const error = new Error(message);
  if (!failure) return cause ? Object.assign(error, { failure: { vendorMessage: cause } }) : error;
  const facts: FailureRecord = { ...failure };
  delete (facts as { stderrTail?: string }).stderrTail;
  return Object.assign(error, { failure: { ...facts, vendorMessage: cause || failure.code } });
}
