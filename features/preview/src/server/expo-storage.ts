// jini-first: glue — which files under <workspace>/expo Jenzi made itself and may delete again
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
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
/** Held for a moment to choose an SDK copy and note its use, and to check that before one is removed. */
export const sdkUseLock = 'sdk-use.lock';
/** What `.installed` says in a copy without native libraries and spare packages. Copies made before 2027-01 left it empty. */
export const sdkLayout = '2';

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

/** What a folder holds. Links count for nothing and are not followed. */
export const folderBytes = async (path: string) => (await measureStorageTree({ root: path, targets: [] })).total.knownBytes;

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
export const within = (path: string, folder: string) => path === folder || path.startsWith(folder + sep);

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
  for (const name of await folderNames(parent)) {
    // Sessions made before 2027-01 name no owner. A preview left open for a whole day is not worth weeks of leftovers.
    const old = /^session-[A-Za-z0-9]{6}$/.test(name) && await ownFolder(parent, name)
      && Date.now() - (await lstat(join(parent, name))).mtimeMs > dayMs;
    const orphan = name.endsWith(usesSuffix) && !await lstat(join(parent, name.slice(0, -usesSuffix.length) + '.lock')).catch(missing);
    if (old || orphan) await rm(join(parent, name), { recursive: true, force: true });
  }
}

/** Every folder of <workspace>/expo a phone preview still reads, relative to it. Counts sessions of any Jenzi here. */
export async function foldersInUse(work: string) {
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
      caches.push({ path, openApp, usedAt: times.reduce((a, b) => Math.max(a, b), 0), bytes: await folderBytes(path) });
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

const sdkFolder = /^(linked-)?sdk-(\d+)\.(\d+)\.(\d+)(?:-[a-f0-9]{8})?(\.next|\.previous-\w+|\.current)?$/;
/** Below zero when this name belongs to an earlier Expo version than `version`. */
function compareVersion(parts: readonly string[], version: string) {
  const current = version.split('.').map(Number);
  return parts.map((part, index) => Number(part) - (current[index] ?? 0)).find(Boolean) ?? 0;
}

type Installed = { installed: () => Promise<boolean> };

/**
 * Removes the SDK copies nobody needs once this version's SDK works: earlier Expo versions, staging and rollback folders,
 * and copies an add-on replaced. Never one that an open preview uses, and never a later version's.
 */
async function retireCopies({ work, version, sdk, linked, signal }: {
  work: string; version: string; sdk: Installed & { modules: () => Promise<string> }; linked: Installed; signal: AbortSignal;
}) {
  if (!await sdk.installed()) return;
  const trash = join(work, 'evicted');
  const moved: string[] = [];
  const names = async () => (await folderNames(work)).filter(name => sdkFolder.test(name));
  const current = async () => basename(dirname(await sdk.modules()));
  const first = 'sdk-' + version;
  // Most passes find only the copies in place, and need no lock to see that.
  const settled = new Set([await current(), first + '.current', 'linked-' + first]);
  if ((await names()).every(name => settled.has(name))) return;
  await whileNoInstall(work, signal, () => waitForExpoLock({ lockPath: join(work, sdkUseLock), signal, async run() {
    if (!await sdk.installed()) return;
    const [inPlace, used, linkedReady] = [await current(), await foldersInUse(work), await linked.installed()];
    for (const name of await names()) {
      const [, isLinked, major, minor, patch, leftover] = sdkFolder.exec(name)!;
      const age = compareVersion([major!, minor!, patch!], version);
      const spare = age < 0 || age === 0 && leftover !== '.current'
        && (isLinked ? Boolean(leftover) && linkedReady : name !== inPlace);
      if (!spare || used.some(path => within(path, name))) continue;
      if (leftover === '.current') { await rm(join(work, name), { force: true }); continue; }
      if (!await ownFolder(work, name)) continue;
      // Out of place at once, so a deletion cut short cannot leave a part that looks installed.
      await mkdir(trash, { recursive: true });
      const target = join(trash, randomUUID());
      await rename(join(work, name), target);
      moved.push(target);
    }
  } }));
  for (const path of moved) await rm(path, { recursive: true, force: true });
}

/** Frees what earlier runs left in <workspace>/expo. Each step stands alone, so one that fails does not stop the others. */
export function createExpoTidy({ work, version, sdk, linked, reporter }: {
  work: string; version: string; reporter?: Pick<ErrorReporter, 'record'>;
  sdk: Parameters<typeof retireCopies>[0]['sdk'] & { shrink: (used: () => Promise<readonly string[]>, signal: AbortSignal) => Promise<void> };
  linked: Installed & { shrink: (signal: AbortSignal) => Promise<void> };
}) {
  const shutdown = new AbortController();
  const { signal } = shutdown;
  let running: Promise<void> | undefined;
  let again = false;
  let usedPackages: (() => Promise<readonly string[]>) | undefined;

  const steps: [string, () => Promise<unknown>][] = [
    // Before 2027-01 both installs shared one cache and nothing removed it.
    ['Remove the old npm cache', async () => {
      if (await ownFolder(work, 'npm-cache')) {
        await whileNoInstall(work, signal, () => rm(join(work, 'npm-cache'), { recursive: true, force: true }));
      }
    }],
    ['Remove stale phone sessions', () => sweepPhoneSessions(work, signal)],
    ['Limit the Metro cache', () => trimMetroCache(work, signal)],
    ['Shrink the Expo SDK', async () => { if (usedPackages) await sdk.shrink(usedPackages, signal); }],
    ['Shrink the linked Expo SDK', () => linked.shrink(signal)],
    ['Remove earlier Expo SDKs', () => retireCopies({ work, version, sdk, linked, signal })],
    // What a quit cut short. Nothing is ever taken back out of this folder.
    ['Empty the deleted folders', async () => {
      if (!await ownFolder(work, 'evicted')) return;
      for (const name of await folderNames(join(work, 'evicted'))) await rm(join(work, 'evicted', name), { recursive: true, force: true });
    }],
  ];

  async function pass() {
    again = false;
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
    if (again) await pass();
  }

  function run() {
    if (signal.aborted) return Promise.resolve();
    // What changed during a pass can be what that pass already looked at.
    again = Boolean(running);
    return running ??= pass().finally(() => { running = undefined; });
  }
  return {
    /** One pass at a time. */
    run,
    /**
     * The pass after startup. It waits until the shell has opened, and the shell does not wait for it. `packages` names
     * what the apps here use, so a copy from an earlier Jenzi keeps it.
     */
    start(packages: () => Promise<readonly string[]>) {
      usedPackages = packages;
      void sleep(startDelayMs, undefined, { signal, ref: false }).then(run, () => {});
    },
    async close() { shutdown.abort(); await running; },
  };
}
