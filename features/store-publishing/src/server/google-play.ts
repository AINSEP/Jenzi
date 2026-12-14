import type { State } from './migrations.ts';
import type { Build } from './approval.ts';

export function playStep(state: State, build: Build) {
  if (build.format !== 'aab') return null;
  if (!state.firstConsoleUpload) return state.evidence ? null : 'manual';
  const previous = state.evidence;
  if (previous?.outcome !== 'draft' || previous.buildNumber >= build.buildNumber || previous.buildHash === build.buildHash) return null;
  return 'draft';
}
