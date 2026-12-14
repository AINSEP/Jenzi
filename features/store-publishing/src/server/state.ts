import { lstat, readFile } from 'node:fs/promises';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import type { Store } from '../index.ts';
import { migrate, stateSchema, type State } from './migrations.ts';
import { storePaths } from './paths.ts';

export const accountFor = (store: Store): State['credential']['accountRef'] => store === 'google-play-publishing' ? 'fixture-play' : 'fixture-apple';
export type Scope = { store: Store; appId: string };
export function storeState(location: string, scope: Scope) {
  const { store, appId } = scope;
  const accountRef = accountFor(store);
  const initial = (): State => ({ store, appId, schemaVersion: 2, stateRevision: 0, plugin: null,
    credential: { ready: false, accountRef, revision: null }, evidence: null, firstConsoleUpload: false });
  function checked(value: unknown) {
    const state = stateSchema.parse(value);
    if (state.appId !== appId || state.store !== store || state.credential.accountRef !== accountRef ||
      state.credential.ready !== Boolean(state.credential.revision)) throw new Error('Wrong store scope.');
    return state;
  }
  async function locked<T>(run: (current: State, save: (next: State) => Promise<State>) => Promise<T>) {
    const { filePath } = await storePaths(location, store);
    return withFileLock({ lockPath: filePath + '.lock', async run() {
      const stat = await lstat(filePath).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (stat && (!stat.isFile() || stat.size > 4096)) throw new Error('Invalid store state.');
      const raw = stat ? JSON.parse(await readFile(filePath, 'utf8')) : initial();
      let current = checked(migrate(raw));
      async function save(next: State) {
        if (next.stateRevision !== current.stateRevision) throw new Error('Store revision changed.');
        const data = checked({ ...next, stateRevision: current.stateRevision + 1 });
        await writeJsonFileAtomicAsync({ filePath, data }, { mode: 0o600 });
        current = data;
        return structuredClone(data);
      }
      if (raw.schemaVersion !== current.schemaVersion) await save(current);
      return run(structuredClone(current), save);
    } });
  }
  return { locked, read: () => locked(async current => current) };
}
