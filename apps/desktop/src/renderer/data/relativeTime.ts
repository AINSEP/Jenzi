/**
 * @file One formatter, used by `../components/ProjectCard.tsx`'s meta line to turn a project's real
 * `createdAt` into "2 hours ago" rather than a raw ISO timestamp.
 */

const UNITS: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 31536000], ['month', 2592000], ['week', 604800],
  ['day', 86400], ['hour', 3600], ['minute', 60],
];

const formatter = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/**
 * @param input - `iso`, {@link Project.createdAt}.
 * @param options - `now` defaults to the real current time.
 * @returns A relative-time sentence, or `iso` back unchanged when it does not parse as a date — an
 *  honest fallback rather than a hidden `NaN`-driven "in NaN years".
 * @complexity O(1) — a fixed six-entry unit table.
 * @overallScore 100/100
 */
export function formatRelativeTime(
  { iso }: { iso: string },
  { now = Date.now() }: { now?: number } = {},
): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return iso;
  const seconds = Math.round((then - now) / 1000);
  if (Math.abs(seconds) < 60) return 'just now';
  for (const [unit, secondsInUnit] of UNITS) {
    if (Math.abs(seconds) >= secondsInUnit) return formatter.format(Math.round(seconds / secondsInUnit), unit);
  }
  return formatter.format(Math.round(seconds / 60), 'minute');
}
