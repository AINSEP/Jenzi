import { createInactivityWatchdog } from '@jini-ai/daemon';

export const defaultTurnLimitMinutes = 30;
const maxTurnLimitMinutes = 24 * 60;

/** Overall time limit for one chat turn, on top of the three-minute stream-silence watchdog. Owner can set JENZI_TURN_LIMIT_MINUTES. */
export function turnLimitMs(env: Record<string, string | undefined>): number {
  const minutes = Number(env.JENZI_TURN_LIMIT_MINUTES);
  const valid = Number.isFinite(minutes) && minutes > 0 && minutes <= maxTurnLimitMinutes;
  return (valid ? minutes : defaultTurnLimitMinutes) * 60_000;
}

/** A turn owns two timers. Only the inactivity window resets on progress. Stop both on completion. */
export function startTurnWatchdog({ requestSignal, turnLimit }: { requestSignal: AbortSignal; turnLimit: number }) {
  const deadline = new AbortController();
  const signal = AbortSignal.any([requestSignal, deadline.signal]);
  const watchdog = createInactivityWatchdog({ timeoutMs: 180_000,
    onTimeout: () => deadline.abort(new Error('The engine made no progress for three minutes.')) });
  const timer = setTimeout(() => deadline.abort(new Error(`This turn ran longer than ${Math.round(turnLimit / 60_000)} minutes and was stopped.`)), turnLimit);
  return {
    signal,
    onProgress() { if (!signal.aborted) watchdog.noteActivity({}); },
    stop() { watchdog.cancel({}); clearTimeout(timer); },
  };
}
