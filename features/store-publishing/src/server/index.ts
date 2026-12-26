import { createHmac, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { stores, type Effect, type StoreView, type Version } from '../index.ts';
import { buildSchema, prepare, type Build, type Card, type Plan, type Tab } from './approval.ts';
import { credentials, type Vault } from './credentials.ts';
import { dispatch, type Dispatch } from './dispatch.ts';
import { versionSchema, type State } from './migrations.ts';
import { storeState, type Scope } from './state.ts';
import { nextStep, observed } from './status.ts';

export { credentials } from './credentials.ts';
export type { Build, Plan, Tab } from './approval.ts';
export type { Receipt } from './status.ts';
export type { Scope } from './state.ts';
export type StoreFixture = Dispatch & {
  load(scope: Scope, version: Version): Promise<{ version: Version; digest: string; guidance: string }>;
  build(scope: Scope): Promise<Build>;
  inspect(scope: Scope, effect: Effect): Promise<Tab>;
};
const request = z.strictObject({
  id: z.uuid(), store: z.enum(stores), windowId: z.uuid(),
  action: z.enum(['status', 'select', 'disable', 'save', 'revoke', 'review']),
  version: versionSchema.optional(), challenge: z.string().optional(),
  value: z.string().min(1).max(16_384).optional(),
});

export function createStorePublishing({ host, vault, ownerId, resolve, reporter }: {
  host: StoreFixture; vault: Vault; ownerId: string; resolve(appId: string): Promise<string>;
  reporter?: { record(input: { error: Error; step: string; operation: string }): unknown };
}) {
  const signingKey = randomBytes(32);
  return async function run(input: unknown, signal: AbortSignal, ask: (card: Card) => Promise<'confirm' | 'deny'>): Promise<StoreView> {
    const { action, id, store, windowId, challenge, version, value } = request.parse(input);
    const scope = { appId: id, store };
    const location = await resolve(id);
    const state = storeState(location, scope);
    const broker = credentials(vault, scope);
    function proof(current: State) {
      return createHmac('sha256', signingKey).update(JSON.stringify([ownerId, windowId, current, 'fixture-eas-submit'])).digest('hex');
    }
    async function refresh(current: State, save: (next: State) => Promise<State>) {
      const checked = await observed({ ...current, credential: await broker.status() }, host.read);
      return isDeepStrictEqual(current, checked) ? current : save(checked);
    }
    async function snapshot(current: State) {
      const plugin = current.plugin && await host.load(scope, current.plugin.version);
      if (plugin && (plugin.version !== current.plugin?.version || plugin.digest !== current.plugin.digest)) {
        throw new Error('Store plugin changed.');
      }
      const build = buildSchema.parse(await host.build(scope));
      const view: StoreView = {
        version: plugin?.version ?? null, guidance: plugin?.guidance, challenge: proof(current), credential: current.credential,
        status: current.evidence?.outcome ?? 'idle', next: nextStep(current, build),
      };
      return { view, build };
    }
    async function plan(current: State): Promise<Plan> {
      const { view, build } = await snapshot(current);
      const effect = view.next;
      if (!effect || challenge !== view.challenge || location !== await resolve(id)) throw new Error('Store action changed.');
      const tab = await host.inspect(scope, effect);
      if (tab.appId !== id || tab.accountRef !== current.credential.accountRef || tab.handoff ||
          tab.pending.length !== 1 || tab.pending[0] !== effect) throw new Error('Console context changed.');
      signal.throwIfAborted();
      return { ownerId, windowId, state: current, build, effect, tab,
        target: effect === 'group' ? 'internal-testers' : effect === 'upload' ? 'processing' : 'internal-draft' };
    }
    if (action === 'review') {
      // Do not hold the app/store file lock while waiting for a human. Re-check under it before acting.
      const approval = await state.locked(async (current, save) => prepare(await plan(await refresh(current, save))));
      try {
        const decision = await ask(approval.card);
        return await state.locked(async (current, save) => {
          if (decision === 'deny') {
            approval.close();
            throw new Error('Store action declined.');
          }
          const approved = approval.claim(await plan(await refresh(current, save)), decision);
          const result = await dispatch(approved, host, broker.open, save, (error) => {
            // Record a fixed message: the thrown error can quote the store's response.
            reporter?.record({ error: new Error('Store submission outcome is unknown.', { cause: { name: (error as Error).name, code: (error as NodeJS.ErrnoException).code, status: (error as { status?: number }).status } }), step: 'Submit to store', operation: 'jenzi.store-publishing' });
          });
          return (await snapshot(result)).view;
        });
      } finally {
        approval.close();
      }
    }
    return state.locked(async (current, save) => {
      let next = await refresh(current, save);
      signal.throwIfAborted();
      if (action !== 'status' && challenge !== proof(next)) throw new Error('Store settings changed.');
      if (action === 'select') {
        if (!version) throw new Error('Select a store plugin version.');
        const pin = await host.load(scope, version);
        if (pin.version !== version) throw new Error('Store plugin changed.');
        next = await save({ ...next, plugin: { version, digest: pin.digest } });
      }
      if (action === 'disable') next = await save({ ...next, plugin: null });
      if (action === 'save' || action === 'revoke') {
        if (!next.plugin || (action === 'save' && !value)) throw new Error('Select the store and enter a key.');
        const credential = await broker.replace(next.credential.revision, action === 'save' ? value! : null, signal);
        next = await save({ ...next, credential });
      }
      return (await snapshot(next)).view;
    });
  };
}
