import type { State } from './migrations.ts';
import { accountFor, type Scope } from './state.ts';

export function credentialScope({ appId, store }: Scope) {
  return { appId, accountRef: accountFor(store), store, purpose: 'fixture-eas-submit' } as const;
}
type Key = ReturnType<typeof credentialScope>;
export type Vault = {
  revision(scope: Key): Promise<string | null>;
  replace(scope: Key, revision: string | null, value: string | null, signal: AbortSignal): Promise<string | null>;
  open(scope: Key, revision: string): Promise<string>;
};

/** Public readiness is re-derived from the vault even after a crash between atomic file writes. */
export function credentials(vault: Vault, scope: Scope) {
  const key = credentialScope(scope);
  const summary = (revision: string | null): State['credential'] => ({ ready: revision !== null, accountRef: key.accountRef, revision });
  return {
    status: async () => summary(await vault.revision(key)),
    replace: async (revision: string | null, value: string | null, signal: AbortSignal) =>
      summary(await vault.replace(key, revision, value, signal)),
    open: (revision: string) => vault.open(key, revision),
  };
}
