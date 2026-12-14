/** Outcome of joining one owned native child. */
export type NativeJoin =
  | { status: 'stopped'; pid?: number }
  | { status: 'survived'; pid?: number; remainingPids: number[] }
  | { status: 'unknown'; pid?: number; reason: string };

/**
 * Classify a native join without treating a swallowed census failure as proof.
 *
 * `stopProcesses` from `@jini-ai/platform/process` (0.7.12) does not list
 * processes: it signals the PID and polls `kill(pid, 0)`, so a PID is left out
 * of `remainingPids` only after `ESRCH`, and a failed signal throws (mapped to
 * `censusError`). A daemon callback can still discard a resolved result, so a
 * missing `remainingPids` stays unknown. Only a confirmed child exit or an
 * explicit empty `remainingPids` array is stopped.
 *
 * @param {{ exited: boolean, remainingPids?: number[], censusError?: string }} input
 * @returns {NativeJoin}
 */
export function nativeJoinOutcome({ exited, remainingPids, censusError }: {
  exited: boolean; remainingPids?: number[]; censusError?: string;
}): NativeJoin {
  if (exited) return { status: 'stopped' };
  if (censusError) return { status: 'unknown', reason: censusError };
  if (!Array.isArray(remainingPids)) {
    return { status: 'unknown', reason: 'The process census returned no remainingPids result.' };
  }
  if (remainingPids.length) return { status: 'survived', remainingPids };
  return { status: 'stopped' };
}

/**
 * Decide whether a watchdog may terminate Node.
 *
 * `exit` is safe only when browser, shell and native teardown completed. Any
 * cleanup error (timeout, unknown child lifetime) returns `hold` instead: the
 * process keeps the wrapper's lease and the coordinator must confirm termination.
 *
 * @param {string[]} [cleanupErrors]
 * @returns {{ exit: 2 } | { hold: true, reason: string }}
 */
export function watchdogDisposition(cleanupErrors: readonly string[] = []): { exit: 2 } | { hold: true; reason: string } {
  return cleanupErrors.length
    ? { hold: true, reason: 'HOLD: native termination is unconfirmed; the coordinator wrapper must keep the lease. '
      + cleanupErrors.join('; ') }
    : { exit: 2 };
}
