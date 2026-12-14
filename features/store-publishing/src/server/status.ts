import type { State } from './migrations.ts';
import type { Scope } from './state.ts';
import { appleStep } from './apple-app-store.ts';
import { playStep } from './google-play.ts';
import type { Build } from './approval.ts';

export type Evidence = NonNullable<State['evidence']>;
export type Receipt = Omit<Evidence, 'outcome'> & Scope & { accountRef: string };
export type Readback = (receipt: Receipt) => Promise<{
  worker: Receipt | null;
  console: (Receipt & { outcome: Evidence['outcome'] }) | null;
}>;

function matches(read: Receipt | null, expected: Receipt) {
  return read !== null && read.requestId === expected.requestId && read.buildHash === expected.buildHash &&
    read.buildNumber === expected.buildNumber && read.appId === expected.appId && read.store === expected.store &&
    read.accountRef === expected.accountRef && read.effect === expected.effect;
}

/** A worker acknowledgement alone never proves the console accepted or processed this build. */
export async function observed(state: State, read: Readback): Promise<State> {
  const evidence = state.evidence;
  if (!evidence) return state;
  const { requestId, buildHash, buildNumber, effect } = evidence;
  const expected = { appId: state.appId, store: state.store, accountRef: state.credential.accountRef,
    requestId, buildHash, buildNumber, effect };
  const result = await read({ ...expected });
  const outcome = result.console?.outcome;
  const accepted = matches(result.console, expected) &&
    (effect === 'upload' || effect === 'draft' ? matches(result.worker, expected) : true);
  const valid = effect === 'upload' ? outcome === 'processing' || outcome === 'processed'
    : effect === 'group' ? outcome === 'assigned' : outcome === 'draft';
  if (accepted && valid && outcome) {
    return { ...state, firstConsoleUpload: state.firstConsoleUpload || effect === 'manual', evidence: { ...evidence, outcome } };
  }
  return { ...state, evidence: { ...evidence, outcome: evidence.outcome === 'pending' ? 'pending' : 'unknown' } };
}

export function nextStep(state: State, build: Build) {
  if (!state.plugin || !state.credential.ready) return null;
  return state.store === 'google-play-publishing' ? playStep(state, build) : appleStep(state, build);
}
