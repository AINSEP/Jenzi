import type { State } from './migrations.ts';
import type { Build } from './approval.ts';

export function appleStep(state: State, build: Build) {
  if (build.format !== 'ipa') return null;
  const previous = state.evidence;
  if (!previous) return 'upload';
  return previous.effect === 'upload' && previous.outcome === 'processed' &&
    previous.buildHash === build.buildHash && previous.buildNumber === build.buildNumber ? 'group' : null;
}
