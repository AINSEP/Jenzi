// jini-first: glue — which files under <workspace>/expo Jenzi made itself and may delete again
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { lstat, mkdir, readdir, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { sweepOwnedTempRoots, withFileLock, withOwnedTempRoot } from '@jini-ai/platform/fs';
import { measureStorageTree } from '@jini-ai/platform/retention';
import { waitForExpoLock } from './expo-cache.ts';

/** How long cleanup waits for a running install before it leaves the work to the next pass. */
const busyMs = 2000;
const startDelayMs = 10_000;
const dayMs = 24 * 60 * 60 * 1000;
/** Metro rebuilds what is missing, so these only trade disk for the time of an app's next first bundle. */
export const metroCacheLimits = { maxAgeMs: 14 * dayMs, maxBytes: 150 * 1024 * 1024 };
export const sdkInstallLock = 'sdk-install.lock';

function missing(error: NodeJS.ErrnoException) {
  if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
  return undefined;
}

/** A real folder directly inside `parent`. A link is not one, so cleanup never leaves <workspace>/expo through it. */
export async function ownFolder(parent: string, name: string) {
  const path = join(parent, name);
  const entry = await lstat(path).catch(missing);
  return Boolean(entry?.isDirectory()) && await realpath(path) === join(await realpath(parent), name);
}

export const folderNames = async (path: string) => await readdir(path).catch(missing) ?? [];

/** Runs while no Jenzi on this profile installs Expo. Every version of Jenzi takes these same locks to install. */
export async function whileNoInstall(work: string, signal: AbortSignal, run: () => Promise<void>) {
  const linked = (await folderNames(work)).filter(name => /^linked-sdk-\d+\.\d+\.\d+\.lock$/.test(name));
  const next = (names: string[]): Promise<void> => names.length
    ? waitForExpoLock({ lockPath: join(work, names[0]!), signal, timeoutMs: busyMs, run: () => next(names.slice(1)) })
    : run();
  return next([sdkInstallLock, ...linked]);
}

const sessionPrefix = 'session-';
/** Beside a session folder: which folders of <workspace>/expo it reads, relative to it. */
const usesSuffix = '.uses';
const within = (path: string, folder: string) => path === folder || path.startsWith(folder + sep);

/** The folder of one phone preview. Its lock names the running process, so no cleanup removes it or what it uses. */
export async function openPhoneSession(work: string) {
  const phone = join(work, 'phone');
  await mkdir(phone, { recursive: true });
  const parent = await realpath(phone);
  const base = await realpath(work);
  let end!: () => void;
  const ended = new Promise<void>(resolve => { end = resolve; });
  let closed!: Promise<void>;
  let failure: unknown;
  const root = await new Promise<string>((ready, failed) => {
    closed = withOwnedTempRoot({ parent, prefix: sessionPrefix, id: randomUUID, fs, lock: withFileLock, async work({ root }) {
      ready(root);
      await ended;
      await rm(root + usesSuffix, { force: true });
    } }, { onRemovalError: ({ error }) => { failure = error; } }).catch(failed);
  });
  return {
    root,
    async uses(paths: readonly string[]) {
      const inside = await Promise.all(paths.map(async path => relative(base, await realpath(path).catch(() => path))));
      await writeFile(root + usesSuffix, JSON.stringify(inside));
    },
    async close() {
      end();
      await closed;
      if (failure) throw failure;
    },
  };
}

/** Removes session folders whose process is gone. */
async function sweepPhoneSessions(work: string, signal: AbortSignal) {
  if (!await ownFolder(work, 'phone')) return;
  const parent = await realpath(join(work, 'phone'));
  await sweepOwnedTempRoots({ roots: [{ parent, prefix: sessionPrefix }], fs, lock: withFileLock, clock: { nowMs: Date.now }, signal },
    { olderThanMs: 0, limit: Infinity });
  const names = await folderNames(parent);
  for (const name of names) {
    // Sessions made before 2027-01 name no owner. A preview left open for a whole day is not worth weeks of leftovers.
    const old = /^session-[A-Za-z0-9]{6}$/.test(name) && await ownFolder(parent, name)
      && Date.now() - (await lstat(join(parent, name))).mtimeMs > dayMs;
    const orphan = name.endsWith(usesSuffix) && !names.includes(name.slice(0, -usesSuffix.length) + '.lock');
    if (old || orphan) await rm(join(parent, name), { recursive: true, force: true });
  }
}

/** Every folder of <workspace>/expo a phone preview still reads, relative to it. Counts sessions of any Jenzi here. */
async function foldersInUse(work: string) {
  const phone = join(work, 'phone');
  const base = await realpath(work);
  const used = await Promise.all((await folderNames(phone)).map(async (name): Promise<string[]> => {
    if (name.endsWith(usesSuffix)) return JSON.parse(await readFile(join(phone, name), 'utf8').catch(missing) ?? '[]');
    // A session made before 2027-01 has no such list, only its link to the SDK.
    const link = await readlink(join(phone, name, 'node_modules')).catch(missing);
    return link ? [relative(base, await realpath(link).catch(() => link))] : [];
  }));
  return used.flat();
}

/** Keeps Metro's per-app caches within their limits, oldest first. An app with an open preview keeps all of its own. */
async function trimMetroCache(work: string, signal: AbortSignal) {
  if (!await ownFolder(work, 'metro-cache')) return;
  const root = join(work, 'metro-cache');
  const used = await foldersInUse(work);
  const caches: { path: string; openApp: boolean; usedAt: number; bytes: number }[] = [];
  for (const app of await folderNames(root)) {
    if (!/^[a-f0-9]{64}$/.test(app) || !await ownFolder(root, app)) continue;
    const openApp = used.some(path => within(path, join('metro-cache', app)));
    for (const sdk of await folderNames(join(root, app))) {
      signal.throwIfAborted();
      const path = join(root, app, sdk);
      if (!await ownFolder(join(root, app), sdk)) continue;
      // Metro writes into the numbered folders below, so they can be newer than their parent.
      const times = await Promise.all([path, ...(await folderNames(path)).map(name => join(path, name))]
        .map(async entry => (await lstat(entry).catch(missing))?.mtimeMs ?? 0));
      const { total } = await measureStorageTree({ root: path, targets: [] });
      caches.push({ path, openApp, usedAt: times.reduce((a, b) => Math.max(a, b), 0), bytes: total.knownBytes });
    }
  }
  let bytes = caches.reduce((sum, cache) => sum + cache.bytes, 0);
  for (const cache of caches.filter(({ openApp }) => !openApp).sort((a, b) => a.usedAt - b.usedAt)) {
    if (Date.now() - cache.usedAt <= metroCacheLimits.maxAgeMs && bytes <= metroCacheLimits.maxBytes) break;
    signal.throwIfAborted();
    await rm(cache.path, { recursive: true, force: true });
    bytes -= cache.bytes;
  }
}

/** Frees what earlier runs left in <workspace>/expo. Each step stands alone, so one that fails does not stop the others. */
export function createExpoTidy({ work, reporter }: { work: string; reporter?: Pick<ErrorReporter, 'record'> }) {
  const shutdown = new AbortController();
  const { signal } = shutdown;
  let running: Promise<void> | undefined;

  const steps: [string, () => Promise<unknown>][] = [
    // Before 2027-01 both installs shared one cache and nothing removed it.
    ['Remove the old npm cache', async () => {
      if (await ownFolder(work, 'npm-cache')) {
        await whileNoInstall(work, signal, () => rm(join(work, 'npm-cache'), { recursive: true, force: true }));
      }
    }],
    ['Remove stale phone sessions', () => sweepPhoneSessions(work, signal)],
    ['Limit the Metro cache', () => trimMetroCache(work, signal)],
  ];

  async function pass() {
    if (!(await folderNames(work)).length) return;
    for (const [step, run] of steps) {
      if (signal.aborted) return;
      try { await run(); }
      catch (error) {
        // An install or another Jenzi is busy with these files. The next pass does this step.
        if (signal.aborted || (error as Error).name === 'FileLockTimeoutError') continue;
        reporter?.record({ error, step, operation: 'jenzi.preview' });
      }
    }
  }

  const run = () => signal.aborted ? Promise.resolve() : running ??= pass().finally(() => { running = undefined; });
  return {
    /** One pass at a time. A caller during a pass waits for that one. */
    run,
    /** The pass after startup. It waits until the shell has opened, and the shell does not wait for it. */
    start() { void sleep(startDelayMs, undefined, { signal, ref: false }).then(run, () => {}); },
    async close() { shutdown.abort(); await running; },
  };
}
