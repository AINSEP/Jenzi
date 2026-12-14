export const defaultTurnLimitMinutes = 30;
const maxTurnLimitMinutes = 24 * 60;

/** Overall time limit for one chat turn, on top of the three-minute stream-silence watchdog. Owner can set JENZI_TURN_LIMIT_MINUTES. */
export function turnLimitMs(env: Record<string, string | undefined>): number {
  const minutes = Number(env.JENZI_TURN_LIMIT_MINUTES);
  const valid = Number.isFinite(minutes) && minutes > 0 && minutes <= maxTurnLimitMinutes;
  return (valid ? minutes : defaultTurnLimitMinutes) * 60_000;
}
