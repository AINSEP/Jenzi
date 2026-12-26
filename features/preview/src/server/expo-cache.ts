import { randomUUID } from 'node:crypto';
import { access, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { createNodeDurableJsonPorts } from '@jini-ai/platform/fs/durable-json';
import type { ActiveLinkedExport, ActiveReactFrame, PreviewRevision as RevisionToken, PreviewShownResult, PreviewViewLease } from '../contract.ts';
import { createReactCheckpoints } from './react-checkpoints.ts';

export const maxExportCacheBytes = 64 * 1024 * 1024;
export const expoRegistry = 'https://registry.npmjs.org/';

/** The approved installer reads its own SDK files without inheriting the owner's npm profile. */
export function expoInstallEnv(cwd: string) {
  return { HOME: cwd, TMPDIR: cwd, TEMP: cwd, TMP: cwd, CI: '1', NO_COLOR: '1',
    ELECTRON_RUN_AS_NODE: '1', PATH: process.env.PATH ?? '' };
}
export class ExpoSetupRequired extends Error {
  constructor() { super('Download the Expo SDK first: open the Phone preview, or start the phone preview from chat.'); }
}
const hashPattern = /^[a-f0-9]{24}$/;
export const linkedBindingFile = '.jenzi-linked-binding';
type GoodExport = { key: string; revision: RevisionToken };
type Pins = {
  lastGood: Record<string, GoodExport>;
  leases: Record<string, { owner: string; pid: number; keys: string[] }>;
  activeLinked?: Record<string, ActiveLinkedExport>;
  activeReact?: Record<string, ActiveReactFrame>;
};

function missing(error: NodeJS.ErrnoException) {
  if (error.code !== 'ENOENT') throw error;
}

export async function exists(path: string) {
  try { await access(path); return true; }
  catch (error) { missing(error as NodeJS.ErrnoException); return false; }
}

/** Every named package is in this node_modules. A dependency added later (such as @expo/ui) makes an older install incomplete. */
export async function dependenciesInstalled(nodeModules: string, names: readonly string[]) {
  return (await Promise.all(names.map((name) => exists(join(nodeModules, name, 'package.json'))))).every(Boolean);
}

export class ExpoSdkRollbackError extends Error {}

// jini-first: glue — Promotion of a completed Expo SDK under the installer's existing lock.
export async function activateExpoSdk(next: string, sdk: string) {
  if (!await exists(sdk)) {
    await rename(next, sdk);
    return;
  }

  const backup = await mkdtemp(sdk + '.previous-');
  const previous = join(backup, 'sdk');
  try {
    await rename(sdk, previous);
    try {
      await rename(next, sdk);
    } catch (failure) {
      try { await rename(previous, sdk); }
      catch (cause) {
        // Leave the backup recoverable when the filesystem also refuses to restore it.
        throw new ExpoSdkRollbackError('The new Expo SDK could not be activated. The earlier copy is in ' + basename(backup) + '.',
          { cause: new AggregateError([failure, cause]) });
      }
      throw failure;
    }
  } catch (failure) {
    if (failure instanceof ExpoSdkRollbackError) throw failure;
    await rm(backup, { recursive: true, force: true }).catch(() => {});
    throw failure;
  }
  await rm(backup, { recursive: true, force: true }).catch(() => {
    console.warn('[Jenzi] Could not clean up the previous Expo SDK after activation.');
  });
}

/** Count generated preview files without following links. */
export async function exportBytes(root: string, relative = ''): Promise<number> {
  let bytes = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const child = relative + entry.name;
    if (entry.isDirectory() && /^(?:(?:apps\/)?(?:web|mobile)\/)?assets$/.test(child)) continue;
    const path = join(root, entry.name);
    if (entry.isDirectory()) bytes += await exportBytes(path, child + '/');
    else if (entry.isFile()) bytes += (await stat(path)).size;
  }
  return bytes;
}

export function waitForExpoLock<T>({ lockPath, signal, run, timeoutMs }: {
  lockPath: string; signal: AbortSignal; run: () => Promise<T>; timeoutMs?: number;
}) {
  signal.throwIfAborted();
  return withFileLock({ lockPath, run: () => { signal.throwIfAborted(); return run(); } },
    { createParent: true, timeoutMs, sleep: ({ durationMs }) => setTimeout(durationMs, undefined, { signal }) });
}

function keyFromUrl(url: string, isAppId: (value: string) => boolean) {
  const [, id, hash, filename, extra] = new URL(url).pathname.split('/');
  if (!isAppId(id) || !hashPattern.test(hash) || filename !== 'index.html' || extra !== undefined) {
    throw new Error('Invalid preview URL.');
  }
  return id + '/' + hash;
}

/** Keep last-good and active view pins visible to every shell sharing this profile. */
export function createExpoCache(work: string, isAppId: (value: string) => boolean, shellStaticRoot?: string) {
  const directory = join(work, 'exports');
  const manifest = join(work, 'pins.json');
  const owner = randomUUID();
  const trash = join(work, 'evicted');
  const lockPath = join(work, 'publish.lock');
  const lock = <T>(signal: AbortSignal, run: () => Promise<T>) => waitForExpoLock({ lockPath, signal, run });
  const { process: processIdentity } = createNodeDurableJsonPorts({});
  const cleanupSignal = new AbortController().signal;
  const react = createReactCheckpoints(dirname(work), isAppId, shellStaticRoot);
  const reactViews = new Map<string, { id: string; revoke: () => void }>();

  async function read(): Promise<Pins> {
    const raw = await readFile(manifest, 'utf8').catch((error: NodeJS.ErrnoException) => { missing(error); return undefined; });
    if (raw === undefined) return { lastGood: {}, leases: {} };
    try { return JSON.parse(raw); }
    catch { throw new Error('The Expo preview index could not be read.'); }
  }

  const write = (pins: Pins) => writeJsonFileAtomicAsync({ filePath: manifest, data: pins }, { mode: 0o600 });
  const sweepReact = (pins: Pins) => react.sweep(pins.activeReact ?? {}).catch((error: NodeJS.ErrnoException) => {
    console.warn('[Jenzi] Could not clean up saved React previews.', error.code);
  });

  async function completeLinkedExport(id: string, key: string, binding: string) {
    if (!isAppId(id) || !key.startsWith(id + '/') || !hashPattern.test(key.slice(id.length + 1))) return false;
    const dir = join(directory, key);
    try {
      if (await realpath(dir) !== join(await realpath(directory), key)) return false;
      const page = await lstat(join(dir, 'index.html'));
      if (!page.isFile() || !page.size) return false;
      const proofPath = join(dir, linkedBindingFile);
      const proof = await lstat(proofPath);
      return proof.isFile() && proof.size === binding.length && await readFile(proofPath, 'utf8') === binding;
    } catch { return false; }
  }

  /** Select victims before deleting anything, so a pinned-capacity refusal leaves the cache intact. */
  async function evictionPlan(pins: Pins, key: string, bytes: number) {
    const id = key.split('/')[0];
    const protectedKeys = new Set([...Object.values(pins.lastGood).map((record) => record.key),
      ...Object.values(pins.activeLinked ?? {}).flatMap(record => typeof record?.key === 'string' ? [record.key] : []),
      ...Object.values(pins.leases).flatMap((lease) => lease.keys), key]);
    const apps = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      missing(error);
      return [];
    });
    const candidates: { key: string; bytes: number; modified: number; sameApp: boolean }[] = [];
    let total = bytes;
    let previous = 0;
    for (const app of apps) {
      if (!app.isDirectory() || !isAppId(app.name)) continue;
      for (const entry of await readdir(join(directory, app.name), { withFileTypes: true })) {
        if (!entry.isDirectory() || !hashPattern.test(entry.name)) continue;
        const existing = app.name + '/' + entry.name;
        if (existing === key) continue;
        const path = join(directory, existing);
        const size = await exportBytes(path);
        total += size;
        const sameApp = app.name === id;
        if (sameApp) previous++;
        if (!protectedKeys.has(existing)) candidates.push({ key: existing, bytes: size, sameApp, modified: (await stat(path)).mtimeMs });
      }
    }
    const victims: string[] = [];
    for (const entry of candidates.sort((a, b) => a.modified - b.modified || a.key.localeCompare(b.key))) {
      if (total <= maxExportCacheBytes && (!entry.sameApp || previous <= 1)) continue;
      victims.push(entry.key);
      total -= entry.bytes;
      if (entry.sameApp) previous--;
    }
    if (total > maxExportCacheBytes) {
      throw new Error('The preview cache is full. Open previews and last-good exports are pinned, leaving no room for this export.');
    }
    return victims;
  }

  function putLease(pins: Pins, slot: string, keys: string[]) {
    if (keys.length) pins.leases[slot] = { owner, pid: process.pid, keys };
    else delete pins.leases[slot];
  }

  /** Reserve an export before handing it to a source commit. No SDK work holds the publish lock. */
  async function reserve(key: string, signal: AbortSignal, staged?: { path: string; bytes: number }) {
    const moved: string[] = [];
    const slot = randomUUID();
    try {
      return await lock(signal, async () => {
        const destination = join(directory, key);
        const complete = await exists(join(destination, 'index.html'));
        if (!complete && !staged) return undefined;
        const pins = await read();
        if (!complete && staged) {
          for (const [lease, record] of Object.entries(pins.leases)) {
            if (!Number.isSafeInteger(record.pid) || record.pid < 1 || !processIdentity.isAlive({ pid: record.pid })) delete pins.leases[lease];
          }
          if (Object.values(pins.lastGood).some((record) => record.key === key)
            || Object.values(pins.activeLinked ?? {}).some(record => record?.key === key)
            || Object.values(pins.leases).some((record) => record.keys.includes(key))) {
            throw new Error('The pinned preview export is incomplete. Its files were not replaced.');
          }
          const victims = await evictionPlan(pins, key, staged.bytes);
          signal.throwIfAborted();
          await mkdir(dirname(destination), { recursive: true });
          if (victims.length || await exists(destination)) await mkdir(trash, { recursive: true });
          async function moveAside(path: string) {
            const target = join(trash, randomUUID());
            await rename(path, target);
            moved.push(target);
          }
          if (await exists(destination)) await moveAside(destination);
          await rename(staged.path, destination);
          for (const victim of victims) await moveAside(join(directory, victim));
        }
        putLease(pins, slot, [key]);
        await write(pins);
        return {
          key,
          activate: (revision: RevisionToken) => lock(cleanupSignal, async () => {
            const pins = await read();
            if (!pins.leases[slot]?.keys.includes(key)) return false;
            const id = key.split('/')[0];
            const previous = pins.lastGood[id];
            const accepted = !previous || previous.revision.generation <= revision.generation;
            if (accepted) pins.lastGood[id] = { key, revision };
            putLease(pins, slot, []);
            await write(pins);
            return accepted;
          }),
          release: () => release(slot),
        };
      });
    } finally {
      await Promise.all(moved.map((path) => rm(path, { recursive: true, force: true }).catch((error) => {
        console.warn('[Jenzi] Could not remove an evicted preview export.', (error as NodeJS.ErrnoException).code);
      })));
    }
  }

  function release(slot: string) {
    return lock(cleanupSignal, async () => {
      const pins = await read();
      if (!pins.leases[slot]) return;
      putLease(pins, slot, []);
      await write(pins);
    });
  }

  /** Revoke an app's published exports, including pins held by still-connected views. */
  function removeApp(id: string) {
    if (!isAppId(id)) throw new Error('Invalid app ID.');
    return lock(cleanupSignal, async () => {
      const pins = await read();
      let changed = Object.hasOwn(pins.lastGood, id);
      delete pins.lastGood[id];
      if (pins.activeLinked && Object.hasOwn(pins.activeLinked, id)) {
        delete pins.activeLinked[id];
        changed = true;
      }
      const removedReact = pins.activeReact && Object.hasOwn(pins.activeReact, id);
      if (removedReact) {
        delete pins.activeReact![id];
        changed = true;
      }
      for (const view of reactViews.values()) if (view.id === id) view.revoke();
      for (const [slot, lease] of Object.entries(pins.leases)) {
        const keys = lease.keys.filter(key => !key.startsWith(id + '/'));
        if (keys.length === lease.keys.length) continue;
        changed = true;
        if (keys.length) lease.keys = keys;
        else delete pins.leases[slot];
      }
      await rm(join(directory, id), { recursive: true, force: true });
      if (changed) await write(pins);
      if (removedReact) await sweepReact(pins);
    });
  }

  /** A view holds the shown export plus offers not yet acknowledged by the renderer. */
  function openView(id: string, isLiveReact: (id: string) => Promise<boolean>): PreviewViewLease {
    const slot = randomUUID();
    let version = 0;
    let current = 0;
    const offers = new Map<number, string | undefined>();
    let closed = false;
    let revoked = false;
    reactViews.set(slot, { id, revoke: () => { revoked = true; } });
    return {
      offer: (url: string | undefined, signal: AbortSignal) => lock(signal, async () => {
        if (closed) throw new Error('The preview view closed.');
        const key = url && keyFromUrl(url, isAppId);
        if (key && !await exists(join(directory, key, 'index.html'))) throw new Error('The preview export changed. Refresh the preview.');
        if (key) {
          const pins = await read();
          const keys = new Set(pins.leases[slot]?.keys);
          keys.add(key);
          putLease(pins, slot, [...keys]);
          await write(pins);
        }
        offers.set(++version, key);
        return version;
      }),
      shown: (shown, signal, decide) => lock(signal, async () => {
        if (closed || shown < current || !offers.has(shown)) return {};
        const pins = await read();
        const lease = pins.leases[slot];
        const key = offers.get(shown);
        // Trash can revoke a lease while an acknowledgement is in flight.
        if (key && !lease?.keys.includes(key)) return {};
        const decision = decide();
        if (!decision) return {};
        const { update } = decision;
        let changed = false;
        if (update && 'linked' in update) {
          const active = pins.activeLinked ??= {};
          if (update.linked) {
            if (JSON.stringify(active[id]) !== JSON.stringify(update.linked)) {
              active[id] = update.linked;
              changed = true;
            }
          } else if (Object.hasOwn(active, id)) {
            delete active[id];
            changed = true;
          }
        }
        if (lease && shown > current) {
          // A delayed acknowledgment can narrow its existing lease, never restore a revoked pin.
          const retained = new Set([...offers].filter(([sequence]) => sequence >= shown).map(([, key]) => key));
          putLease(pins, slot, lease.keys.filter(key => retained.has(key)));
          changed = true;
        }
        let result: PreviewShownResult = {};
        if (update && 'react' in update) {
          if (revoked || (update.react && !await isLiveReact(id))) return {};
          const active = pins.activeReact ??= {};
          try {
            if (update.react) {
              const row = await react.stage(id, update.react, active);
              if (row) { active[id] = row; changed = true; }
            } else if (Object.hasOwn(active, id)) {
              delete active[id];
              changed = true;
            }
            if (changed) await write(pins);
          } catch (error) {
            // Do not sweep against an unpublished pointer, even if staging succeeded.
            const published = await read().catch(() => undefined);
            if (published) {
              // A restart shows a saved frame without comparing it with the source, so an older one must not stay.
              // With none saved, the restart builds the app again.
              const saved = published.activeReact;
              if (saved && Object.hasOwn(saved, id)) {
                delete saved[id];
                await write(published);
              }
              await sweepReact(published);
            }
            if (!update.react) throw error;
            result = { error: 'This React frame was not saved for restart.' };
            changed = false;
          }
          if (changed) await sweepReact(pins);
        } else if (changed) await write(pins);
        decision.commit();
        current = shown;
        for (const sequence of offers.keys()) if (sequence < shown) offers.delete(sequence);
        return result;
      }),
      async close() { closed = true; reactViews.delete(slot); await release(slot); },
    };
  }

  return { directory, reserve, openView, removeApp, completeLinkedExport,
    restoreReact(isLiveReact: (id: string) => Promise<boolean>, onFailure?: (error: unknown) => void) {
      return lock(cleanupSignal, async () => {
        const pins = await read();
        const rows = pins.activeReact ?? {};
        const seeds = await react.restore(rows, isLiveReact, onFailure);
        // Keep unavailable rows for live apps so they still report a failed restore, but release dead apps' disk budget.
        const ids = Object.keys(rows);
        if (ids.some(id => !seeds.has(id))) {
          const activeReact = Object.fromEntries(ids.filter(id => seeds.has(id)).map(id => [id, rows[id]]));
          try {
            await write({ ...pins, activeReact });
            pins.activeReact = activeReact;
          } catch (error) {
            console.warn('[Jenzi] Could not remove inactive React preview checkpoints.', (error as NodeJS.ErrnoException).code);
          }
        }
        await sweepReact(pins);
        return seeds;
      });
    },
    async activeLinked() {
      if (!await exists(manifest)) return [];
      return lock(cleanupSignal, async () => Object.entries((await read()).activeLinked ?? {}));
    },
    close: () => lock(cleanupSignal, async () => {
    if (!await exists(manifest)) return;
    const pins = await read();
    const own = Object.entries(pins.leases).filter(([, record]) => record.owner === owner);
    for (const [slot] of own) delete pins.leases[slot];
    if (own.length) await write(pins);
  }) };
}
