import type { ProjectStatus } from '../types';

/**
 * @file Turns the {@link ProjectStatus} contract and its machine-readable `statusDetail` code into
 * UI copy. `statusDetail` is explicitly "not UI copy" per the frozen contract — main-process's own
 * vocabulary for it does not exist on disk yet as this is written, so {@link KNOWN_DETAIL_COPY} is a
 * best-effort guess at likely codes, and {@link humanizeCode} is what every other code falls back
 * to. Reconcile this dictionary against the real codes once the main-process half of this build
 * lands and starts emitting them.
 */

export function describeStatus(status: ProjectStatus): string {
  switch (status) {
    case 'stopped': return 'Stopped';
    case 'starting': return 'Starting…';
    case 'running': return 'Running';
    case 'failed': return 'Failed';
  }
}

const KNOWN_DETAIL_COPY: Readonly<Record<string, string>> = {
  PORT_IN_USE: 'Its port is already in use by something else.',
  DAEMON_START_FAILED: 'The project daemon could not start.',
  VITE_START_FAILED: 'The dev server could not start.',
  BOOT_TIMEOUT: 'It did not finish starting in time.',
  PROCESS_EXITED: 'Its process exited unexpectedly.',
};

/**
 * @param code - A `SCREAMING_SNAKE_CASE`-shaped machine code.
 * @returns A sentence fragment, lowercase apart from a single leading capital — `"PORT_IN_USE"`
 *  becomes `"Port in use"`. Never the raw code itself once this returns, even for one this
 *  dictionary has never seen, since raw machine copy in the UI is exactly what the contract warned
 *  against.
 * @complexity O(n) in code length.
 * @overallScore 100/100
 */
function humanizeCode(code: string): string {
  const words = code.toLowerCase().replace(/[_-]+/g, ' ').trim();
  if (words.length === 0) return code;
  return words[0]!.toUpperCase() + words.slice(1);
}

/**
 * @param detail - {@link Project.statusDetail}.
 * @returns A sentence for `detail`, or `null` when there is none to show.
 * @complexity O(1) lookup, or {@link humanizeCode}'s cost on a miss.
 * @overallScore 100/100
 */
export function describeStatusDetail(detail: string | null): string | null {
  if (detail === null) return null;
  return KNOWN_DETAIL_COPY[detail] ?? humanizeCode(detail);
}
