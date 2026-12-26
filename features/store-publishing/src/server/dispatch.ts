import type { Plan } from './approval.ts';
import type { State } from './migrations.ts';
import { observed, type Readback, type Receipt } from './status.ts';

export type Dispatch = {
  read: Readback;
  submit(receipt: Receipt, key: string): Promise<void>;
  browser(plan: Plan, receipt: Receipt): Promise<void>;
};

/** Persist uncertainty before delivery. A lost process or response cannot cause an automatic repeat. */
export async function dispatch({ plan, requestId }: { plan: Plan; requestId: string },
  host: Dispatch, open: (revision: string) => Promise<string>, save: (next: State) => Promise<State>, report?: (error: unknown) => void) {
  const { state, build, effect } = plan;
  const { buildHash, buildNumber } = build;
  const receipt: Receipt = { appId: state.appId, store: state.store, accountRef: state.credential.accountRef,
    requestId, buildHash, buildNumber, effect };
  const viaWorker = effect === 'draft' || effect === 'upload';
  const key = viaWorker && state.credential.revision ? await open(state.credential.revision) : undefined;
  if (viaWorker && !key) throw new Error('Missing store connection.');
  const pending = await save({ ...state, evidence: { effect, requestId, buildNumber, buildHash, outcome: 'pending' } });
  try {
    if (key) await host.submit(receipt, key);
    else await host.browser(plan, receipt);
    return await save(await observed(pending, host.read));
  } catch (error) {
    report?.(error);
    return save({ ...pending, evidence: { ...pending.evidence!, outcome: 'unknown' } });
  }
}
