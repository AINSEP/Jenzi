import type { SqliteOpener } from '@jini-ai/core/contracts/storage';
import type { SqliteObservationOptions } from '@jini-ai/db/kernel/sqlite';
import { TurnLock } from '@jini-ai/db/kernel';
import type { AppBackendStatus } from '../index.ts';
import { appStoreExists, openAppStore, removeAppStore } from './store.ts';

import { serveMembers, type MemberHost } from './member-site.ts';

export { appOwnerId, ownerPeople, ownerRoutes } from './auth.ts';
export { bindEntries, entryRoutes } from './entries.ts';
export type { AppBackendStatus } from '../index.ts';

/** Own all app connections for this Jenzi shell. App lookup/eligibility belongs to the host. */
export function createAppStores(profile: string, opener: SqliteOpener, host: MemberHost, observation?: SqliteObservationOptions) {
  const sites = new Map<string, Awaited<ReturnType<typeof serveMembers>>>();
  const stores = new Map<string, Awaited<ReturnType<typeof openAppStore>>>();
  const stopped = new Set<string>();
  const lock = new TurnLock();
  let closed = false;

  async function transition<T>(run: () => Promise<T>): Promise<T> {
    await lock.acquire('exclusive');
    try { return await run(); }
    finally { lock.release('exclusive'); }
  }

  function status(id: string, includeSite: boolean): Promise<AppBackendStatus> {
    return transition(async () => {
      const store = stores.get(id);
      if (!store) return { id, state: await appStoreExists(profile, id) ? 'stopped' : 'disabled' };
      if (!includeSite) return { id, state: 'ready' };
      if (!sites.has(id)) sites.set(id, await serveMembers(host, id, store));
      return { id, state: 'ready', appUrl: sites.get(id)!.appUrl };
    });
  }

  async function closeApp(id: string) {
    await sites.get(id)?.close();
    sites.delete(id);
    await stores.get(id)?.close();
    stores.delete(id);
  }

  return {
    status,
    available: (id: string) => transition(async () => !closed && !stopped.has(id) &&
      (stores.has(id) || await appStoreExists(profile, id))),
    enable(id: string): Promise<AppBackendStatus> {
      return transition(async () => {
        if (closed) throw new Error('The Jenzi shell is closing.');
        if (!stores.has(id)) stores.set(id, await openAppStore({ profile, id, opener }, observation));
        stopped.delete(id);
        return { id, state: 'ready' };
      });
    },
    stop(id: string): Promise<AppBackendStatus> {
      return transition(async () => {
        await closeApp(id);
        if (!await appStoreExists(profile, id)) return { id, state: 'disabled' };
        stopped.add(id);
        return { id, state: 'stopped' };
      });
    },
    purge(id: string): Promise<void> {
      return transition(async () => {
        await closeApp(id);
        await removeAppStore(profile, id);
        stopped.delete(id);
      });
    },
    /** Resume an existing opted-in app after a shell restart, never provision from an auth request. */
    use<T>(id: string, run: (store: Awaited<ReturnType<typeof openAppStore>>) => Promise<T>): Promise<T | undefined> {
      return transition(async () => {
        if (closed || stopped.has(id)) return undefined;
        let store = stores.get(id);
        if (!store) {
          if (!await appStoreExists(profile, id)) return undefined;
          store = await openAppStore({ profile, id, opener }, observation);
          stores.set(id, store);
        }
        return run(store);
      });
    },
    close() {
      return transition(async () => {
        closed = true;
        await Promise.all([...sites.values()].map(site => site.close()));
        sites.clear();
        const results = await Promise.allSettled([...stores.values()].map(store => store.close()));
        stores.clear();
        const failures = results.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
        if (failures.length) throw new AggregateError(failures, 'Could not close app storage');
      });
    },
  };
}
