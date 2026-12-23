// jini-first: glue — keeps Jini's typed run failure on the error Jenzi reports for one reply.
import type { FailureRecord } from '@jini-ai/core/redaction';

/** The daemon puts `failure` on a run's `error` and `end` events. Later facts win. */
export function mergeRunFailure(previous: FailureRecord | undefined, event: { kind: string; payload: unknown }) {
  if (event.kind !== 'error' && event.kind !== 'end') return previous;
  const next = (event.payload as { failure?: FailureRecord } | undefined)?.failure;
  return next ? { ...previous, ...next } : previous;
}

/** `cause` is the already redacted text. The raw vendor message and stderr are not carried on. */
export function replyError(message: string, failure: FailureRecord | undefined, cause: string | undefined) {
  const error = new Error(message);
  if (!failure) return error;
  const facts: FailureRecord = { ...failure };
  delete (facts as { stderrTail?: string }).stderrTail;
  return Object.assign(error, { failure: { ...facts, vendorMessage: cause || failure.code } });
}
