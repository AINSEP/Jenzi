// jini-first: glue — words Jenzi's chat incident and picks the run facts its private log keeps.
import { approveCause } from '@jini-ai/core/errors/approved-cause';
import { formatIncidentCopy, type ErrorReporter } from '@jini-ai/core/errors/reporter';
import { fromThrown } from '@jini-ai/core/redaction';

type Tracker = Parameters<ErrorReporter['describe']>[0]['tracker'];

/** The person owns this chat, so they may read why their own engine run failed. */
export function describeChatFailure(reporter: ErrorReporter, error: unknown, tracker: Tracker) {
  const step = 'Run engine';
  const message = 'Jenzi could not finish this reply.';
  const action = 'Try sending your message again.';
  const cause = (error as { failure?: { vendorMessage?: string } } | undefined)?.failure?.vendorMessage;
  const failed = reporter.describe({ error, step, scope: 'shell', operation: 'jenzi.chat', tracker,
    fallback: { message, action } },
    cause ? { audience: 'authorized', approvedCause: approveCause({ step, cause }) } : { audience: 'signed-in' });
  const errorId = failed.receipt?.errorId;
  const shown = cause && failed.failure?.cause;
  return { error: formatIncidentCopy({ message: message + ' ' + action + (shown ? '\nCause: ' + shown : ''),
    reference: errorId }), errorId };
}

/** Structured fields only: no vendor message, stderr or other free text reaches the log. */
export function loggedFailureFields(error: unknown) {
  const name = /^[A-Za-z0-9_.-]{1,64}$/;
  const fields: { errorType?: string; errorCode?: string; httpStatus?: number; exitCode?: number; signal?: string } = {};
  let link = error;
  // A fixed-message incident keeps its reason on `cause`. The nearest link that states a fact wins.
  for (let depth = 0; depth < 4 && link !== undefined && link !== null; depth++) {
    const { code, status, exitCode, signal } = fromThrown({ error: link });
    const type = (link as { name?: unknown }).name;
    if (depth && typeof type === 'string' && type !== 'Error' && name.test(type)) fields.errorType ??= type;
    if (code !== 'UNKNOWN_ERROR' && name.test(code)) fields.errorCode ??= code;
    if (status !== undefined) fields.httpStatus ??= status;
    if (exitCode !== undefined) fields.exitCode ??= exitCode;
    if (signal && name.test(signal)) fields.signal ??= signal;
    link = (link as { cause?: unknown }).cause;
  }
  return fields;
}
