import { createInactivityWatchdog } from '@jini-ai/daemon';

const invalidSettingFallbackMinutes = 30;
const maxTurnLimitMinutes = 24 * 60;

const idleLimitMs = 3 * 60_000;
const toolHeartbeatMs = 60_000;

/** Only an owner setting adds a deadline to active work. Keep the bounded fallback for malformed explicit settings. */
export function turnLimitMs(env: Record<string, string | undefined>): number | undefined {
  if (env.JENZI_TURN_LIMIT_MINUTES === undefined) return undefined;
  const minutes = Number(env.JENZI_TURN_LIMIT_MINUTES);
  const valid = Number.isFinite(minutes) && minutes > 0 && minutes <= maxTurnLimitMinutes;
  return (valid ? minutes : invalidSettingFallbackMinutes) * 60_000;
}

/** Only the inactivity window resets on progress. The optional owner deadline remains absolute. */
export function startTurnWatchdog({ requestSignal, turnLimit }: { requestSignal: AbortSignal; turnLimit?: number }) {
  const deadline = new AbortController();
  const signal = AbortSignal.any([requestSignal, deadline.signal]);
  const watchdog = createInactivityWatchdog({ timeoutMs: idleLimitMs,
    onTimeout: () => deadline.abort(new Error('The engine made no progress for three minutes.')) });
  const timer = turnLimit === undefined ? undefined : setTimeout(() => {
    deadline.abort(new Error(`This turn ran longer than ${Math.round(turnLimit / 60_000)} minutes and was stopped.`));
  }, turnLimit);
  return {
    signal,
    onProgress() { if (!signal.aborted) watchdog.noteActivity({}); },
    stop() { watchdog.cancel({}); clearTimeout(timer); },
  };
}

/**
 * While a Jenzi tool the engine called is still working (an npm test, a package install, a card the owner has
 * not answered yet), the engine is waiting on Jenzi, not stuck. Count that as progress until the tool settles;
 * tool deadlines and any explicit owner budget still apply.
 */
export async function whileToolRuns<T>(onProgress: (() => void) | undefined, work: () => Promise<T>): Promise<T> {
  onProgress?.();
  if (!onProgress) return work();
  const beat = setInterval(onProgress, toolHeartbeatMs);
  (beat as { unref?: () => void }).unref?.();
  try { return await work(); } finally { clearInterval(beat); }
}
