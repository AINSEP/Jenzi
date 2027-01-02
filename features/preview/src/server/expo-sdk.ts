// jini-first: glue — Jenzi's one Expo SDK: what the first download holds, how an add-on joins it, and which copy is current
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { writeFileAtomicAsync } from '@jini-ai/platform/fs';
import { activateExpoSdk, dependenciesInstalled, exists, ExpoSetupRequired, waitForExpoLock } from './expo-cache.ts';
import { expoGoDependencies, readBundledModules, sdkPackages, withSdkPeers } from './expo-go-modules.ts';
import { phoneBridgePackages } from './phone-bridge-client.ts';
import { cloneExpoCopy, removeNativeLibraries } from './expo-natives.ts';
import { ExpoNpmError, runExpoNpm } from './expo-npm.ts';
import { ownFolder, sdkInstallLock, sdkLayout, sdkUseLock } from './expo-storage.ts';

type Versions = Record<string, string>;

/** Some packages are large downloads: Skia's are 290 MB, though most of it is dropped again. The owner can cancel sooner. */
const installTimeoutMs = 600_000;

const readOptional = (path: string) => readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
  if (error.code !== 'ENOENT') throw error;
  return undefined;
});

/** Could not fetch a package of Expo's catalog. The copy in use is unchanged, so the same request can be repeated. */
export class ExpoPackageError extends ToolInputError {
  constructor(names: readonly string[], cause: Error) {
    const list = names.join(', ');
    super({ message: cause instanceof ExpoNpmError && cause.offline
      ? `Could not download ${list} for the phone preview. Check the internet connection, then try again.`
      : `Could not install ${list} for the phone preview. ${cause.message}` });
    this.cause = cause;
  }
}

/**
 * Packages of the catalog this tree needs at its top level, where the preview looks for them, but does not have there:
 * those npm put lower down, the peers of those it has, and what Jenzi's own phone bridge runs with. Optional peers count:
 * a package goes without one silently, and until 2027-01 every one of them was there.
 */
async function unmetPackages(modules: string, catalog: Versions) {
  const names = Object.keys(catalog);
  const present = new Set((await Promise.all(names.map(async name =>
    await exists(join(modules, name, 'package.json')) ? [name] : []))).flat());
  // npm can tuck a dependency under the one package that asked for it.
  const tree = JSON.parse(await readOptional(join(modules, '.package-lock.json')) ?? '{}').packages ?? {};
  const nested = Object.keys(tree).map(path => path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length));
  const wanted = [...phoneBridgePackages, ...nested, ...await withSdkPeers(modules, [...present], catalog, true)];
  return [...new Set(wanted)].filter(name => Object.hasOwn(catalog, name) && !present.has(name));
}

/**
 * The first download holds `dependencies` and what they require. Every other package of Expo's catalog is an add-on,
 * fetched when an app needs it. A copy never changes once it is current: an add-on is installed in a clone that then
 * becomes the current one, so a running preview keeps the copy it opened with and a failure leaves nothing behind.
 */
export function createExpoSdk(work: string, dependencies: Versions & { expo: string }, onPublished: () => void = () => {}) {
  const core = Object.keys(dependencies);
  const first = 'sdk-' + dependencies.expo;
  const pointer = join(work, first + '.current');
  const next = join(work, first + '.next');

  /** The current copy's folder name. The first one has no suffix, and none is named until an add-on makes another. */
  async function folder() {
    const name = (await readOptional(pointer))?.trim() ?? '';
    return name.startsWith(first + '-') && /^[a-f0-9]{8}$/.test(name.slice(first.length + 1))
      && await exists(join(work, name, '.installed')) ? name : first;
  }
  const modulesOf = (name: string) => join(work, name, 'node_modules');
  const modules = async () => modulesOf(await folder());

  async function ready(tree: string) {
    if (!await exists(join(tree, 'expo', 'bin', 'cli'))) return false;
    const bundled = await readBundledModules(tree);
    // A missing catalog must not make an interrupted install look like a complete SDK with zero modules.
    if (!bundled || typeof bundled !== 'object' || Array.isArray(bundled) || !Object.keys(bundled).length) return false;
    return dependenciesInstalled(tree, [...core, ...phoneBridgePackages.filter(name => Object.hasOwn(bundled, name))]);
  }
  async function installed() {
    const name = await folder();
    return await exists(join(work, name, '.installed')) && ready(modulesOf(name));
  }

  /** Every package of Expo's catalog and the version to ask for, installed or not. */
  const catalog = async () => sdkPackages(await modules(), dependencies);

  /** Packages of the catalog among `names` that this copy does not have. */
  async function lacking(names: readonly string[], tree?: string) {
    const from = tree ?? await modules();
    const known = await catalog();
    const listed = [...new Set(names)].filter(name => Object.hasOwn(known, name));
    return (await Promise.all(listed.map(async name => await exists(join(from, name, 'package.json')) ? [] : [name]))).flat();
  }

  async function installTree(wanted: Versions, fresh: boolean, signal: AbortSignal) {
    for (let peers = fresh; ; peers = false) {
      await writeFile(join(next, 'package.json'), JSON.stringify({ name: 'jenzi-expo-preview', private: true, dependencies: wanted }));
      // Expo's catalog includes tooling (jest-expo, react-server-dom-webpack) whose peer ranges disagree with the SDK's own
      // React pin. Peers come from the catalog below, at Expo's versions; npm just does not pick its own.
      await runExpoNpm(next, ['install', ...peers ? [] : ['--legacy-peer-deps']], { signal, timeout: installTimeoutMs });
      const tree = join(next, 'node_modules');
      const known = await sdkPackages(tree, dependencies);
      const more = (await unmetPackages(tree, known)).filter(name => !Object.hasOwn(wanted, name));
      if (!more.length) return;
      wanted = { ...wanted, ...Object.fromEntries(more.map(name => [name, known[name]!])) };
    }
  }

  /** Builds a copy beside the current one, starting from `from` when given, and hands it over only when it is complete. */
  async function build({ from, wanted, signal, publish }: {
    from?: string; wanted: Versions; signal: AbortSignal; publish: () => Promise<void>;
  }) {
    signal.throwIfAborted();
    await rm(next, { recursive: true, force: true });
    try {
      if (from) await cloneExpoCopy(join(work, from), next, signal);
      else await mkdir(next, { recursive: true });
      await installTree(wanted, !from, signal);
      const tree = join(next, 'node_modules');
      await removeNativeLibraries(tree, signal);
      if (!await ready(tree) || !await dependenciesInstalled(tree, Object.keys(wanted))) {
        throw new Error('npm did not install every package the Expo preview asked for.');
      }
      signal.throwIfAborted();
      await writeFile(join(next, '.installed'), sdkLayout);
      await publish();
    } finally { await rm(next, { recursive: true, force: true }); }
  }

  /** Makes the finished clone the current copy. Previews already open stay on the earlier one. */
  async function publishClone() {
    const name = first + '-' + randomBytes(4).toString('hex');
    await rename(next, join(work, name));
    await writeFileAtomicAsync({ filePath: pointer, content: name });
    onPublished();
  }

  const locked = <T>(signal: AbortSignal, run: () => Promise<T>) =>
    waitForExpoLock({ lockPath: join(work, sdkInstallLock), signal, timeoutMs: Infinity, run });

  /** The first download. Only an accepted download may call this. */
  const install = (signal: AbortSignal) => locked(signal, async () => {
    if (await installed()) return;
    await build({ wanted: { ...dependencies }, signal, async publish() {
      await activateExpoSdk(next, join(work, first));
      await rm(pointer, { force: true });
    } }).catch((error: unknown) => {
      if (!(error instanceof ExpoNpmError)) throw error;
      throw new Error('Could not install Expo preview dependencies. ' + error.message, { cause: error.cause });
    });
  });

  /** What Jenzi asked npm for in this copy. */
  async function requested(name: string): Promise<Versions> {
    return { ...JSON.parse(await readOptional(join(work, name, 'package.json')) ?? '{}').dependencies, ...dependencies };
  }

  /**
   * Fetches the packages among `names` that Expo's catalog lists and the current copy lacks, with their peers.
   * `started` hears which ones, if any. The owner accepted the Expo download, so this asks nobody; before that it refuses.
   */
  async function add(names: readonly string[], signal: AbortSignal, started?: (missing: readonly string[]) => void) {
    const asked = await lacking(names);
    if (!asked.length) return;
    if (!await installed()) throw new ExpoSetupRequired();
    started?.(asked);
    await locked(signal, async () => {
      // Another app can have fetched them while this one waited.
      const missing = await lacking(names);
      if (!missing.length) return;
      const from = await folder();
      const known = await catalog();
      const wanted = { ...await requested(from), ...Object.fromEntries(missing.map(name => [name, known[name]!])) };
      try { await build({ from, wanted, signal, publish: publishClone }); }
      catch (error) {
        signal.throwIfAborted();
        throw new ExpoPackageError(missing, error as Error);
      }
    });
  }

  /** The current copy's name when it was made before 2027-01, with all of Expo's catalog and its native libraries. */
  async function fullCopy() {
    const name = await folder();
    return await installed() && await readOptional(join(work, name, '.installed')) !== sdkLayout && await ownFolder(work, name) ? name : undefined;
  }

  /** Brings a copy of an earlier Jenzi down to the core packages and what `used` names. Until that is done it stays as it is. */
  async function shrink(used: () => Promise<readonly string[]>, signal: AbortSignal) {
    if (!await fullCopy()) return;
    const names = await used();
    await locked(signal, async () => {
      const from = await fullCopy();
      if (!from) return;
      const tree = modulesOf(from);
      const known = await catalog();
      const needed = await withSdkPeers(tree, [...core, ...phoneBridgePackages, ...names], known, true);
      const keep = new Set((await Promise.all(needed.map(async name => await exists(join(tree, name, 'package.json')) ? [name] : []))).flat());
      if (Object.keys(await requested(from)).some(name => !keep.has(name))) {
        const wanted = Object.fromEntries([...keep].map(name => [name, known[name]!]));
        return build({ from, wanted, signal, publish: publishClone });
      }
      await removeNativeLibraries(tree, signal);
      await writeFileAtomicAsync({ filePath: join(work, from, '.installed'), content: sdkLayout });
    });
  }

  /** Hands out the current copy. `record` notes who uses it before cleanup can look, so cleanup cannot remove it. */
  const claim = (signal: AbortSignal, record: (tree: string) => Promise<void>) =>
    waitForExpoLock({ lockPath: join(work, sdkUseLock), signal, async run() {
      const tree = await modules();
      await record(tree);
      return tree;
    } });

  /** Every package of Expo's catalog beyond the first download. Empty until Expo itself is installed. */
  async function goModules(): Promise<ReadonlySet<string>> {
    const bundled = await readBundledModules(await modules());
    return new Set(bundled === undefined ? [] : Object.keys(expoGoDependencies(bundled, core)));
  }

  return { installed, install, add, lacking, claim, catalog, goModules, modules, shrink };
}

/** What a phone preview needs of the SDK. */
export type PhoneSdk = Pick<ReturnType<typeof createExpoSdk>, 'add' | 'lacking' | 'claim'>;
