import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExpoDownloadStatus } from '../contract.ts';
import type { ExpoHost, PreviewPortPlan } from './expo-host.ts';
import { activateExpoSdk, createExpoCache, ExpoSdkRollbackError, dependenciesInstalled, exists, waitForExpoLock } from './expo-cache.ts';
import { expoGoDependencies, readBundledModules, sdkPackages, withSdkPeers } from './expo-go-modules.ts';
import { createPhonePreview } from './expo-phone.ts';
import { createLinkedPreview, type LinkedPreviewListeners } from './linked.ts';
import { runExpoNpm } from './expo-npm.ts';
import { removeNativeLibraries } from './expo-natives.ts';
import { createExpoTidy, sdkInstallLock } from './expo-storage.ts';
type Files = Record<string, string>;

// Expo's own Metro defaults. Expo Go resolves whatever the installed SDK provides, @expo/ui included.
const metroConfig = [
  "const { getDefaultConfig } = require('expo/metro-config');",
  "const { resolve } = require('node:path');",
  'const config = getDefaultConfig(__dirname);',
  'module.exports = config;',
].join('\n');

/** Install the approved Expo SDK once and serve phone previews from it. Jenzi never exports Expo apps for the web. */
export function createExpoPreview<Board extends { tasks: readonly unknown[] }>(dataDir: string, shellOrigin: string, portPlan: PreviewPortPlan,
  { expoAppFiles, expoFacesFiles, expoDependencies }: { expoAppFiles: Files; expoFacesFiles: Files; expoDependencies: Record<string, string> & { expo: string } },
  hostPorts: ExpoHost<Board>, linkedPreview?: LinkedPreviewListeners) {
  const { runPhone, isAppId } = hostPorts;
  const work = join(dataDir, 'expo');
  const sdk = join(work, 'sdk-' + expoDependencies.expo);
  const tidy = createExpoTidy({ work, reporter: hostPorts.reporter });
  const cache = createExpoCache(work, isAppId, hostPorts.shellStaticRoot);
  const phone = createPhonePreview({ dataDir, expoModules: join(sdk, 'node_modules'), expoDependencies,
    metroConfig, runPhone, metroFetch: hostPorts.metroFetch, expoAppFiles, expoFacesFiles, reporter: hostPorts.reporter, onEnded: () => void tidy.run() });
  const shutdown = new AbortController();

  const marker = join(sdk, '.installed');
  const core = Object.keys(expoDependencies);
  const nodeModules = join(sdk, 'node_modules');
  /** Every package the staged SDK's own list names (the shared cache). Empty until Expo itself is installed. */
  async function goModules(): Promise<ReadonlySet<string>> {
    const bundled = await readBundledModules(nodeModules);
    return new Set(bundled === undefined ? [] : Object.keys(expoGoDependencies(bundled, core)));
  }
  /** What an export of an app using `names` must declare from the shared SDK, at the versions sharedPackages reports. */
  async function sharedRequirements(names: readonly string[]) {
    const needed = await withSdkPeers(nodeModules, names, await sharedPackages([]));
    const packages = await sharedPackages(needed);
    return Object.fromEntries(needed.map(name => [name, packages[name]!]));
  }
  /** Report installed versions for requested packages and keep the catalog ranges until setup. */
  async function sharedPackages(names: readonly string[]) {
    const packages = await sdkPackages(nodeModules, expoDependencies);
    for (const name of names) {
      if (!Object.hasOwn(packages, name)) continue;
      try {
        const { version } = JSON.parse(await readFile(join(nodeModules, name, 'package.json'), 'utf8'));
        if (typeof version === 'string' && version) packages[name] = version;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    return packages;
  }
  async function sdkReady(modules = nodeModules) {
    if (!await exists(join(modules, 'expo', 'bin', 'cli'))) return false;
    const bundled = await readBundledModules(modules);
    // A missing catalog must not make an interrupted install look like a complete SDK with zero modules.
    if (!bundled || typeof bundled !== 'object' || Array.isArray(bundled) || !Object.keys(bundled).length) return false;
    return dependenciesInstalled(modules, [...core, ...Object.keys(expoGoDependencies(bundled, core))]);
  }
  const installed = async () => await exists(marker) && sdkReady();
  const linked = createLinkedPreview({ dataDir, shellOrigin, cache, portPlan, listeners: linkedPreview,
    expoVersion: expoDependencies.expo, host: hostPorts, sharedSdk: { installed, installApproved } });

  async function install(signal: AbortSignal) {
    if (await installed()) return;
    signal.throwIfAborted();
    // Built beside the real folder and swapped in when complete, so a failure leaves an earlier copy as it was.
    const next = sdk + '.next';
    const nextModules = join(next, 'node_modules');
    await rm(next, { recursive: true, force: true });
    try { await stage(next, nextModules, signal); }
    // The npm cache is in there too, so neither a finished nor a failed install keeps it.
    finally { await rm(next, { recursive: true, force: true }); }
  }

  async function stage(next: string, nextModules: string, signal: AbortSignal) {
    await mkdir(next, { recursive: true });
    const npm = async (dependencies: Record<string, string>, peers: 'strict' | 'skip') => {
      await writeFile(join(next, 'package.json'), JSON.stringify({ name: 'jenzi-expo-preview', private: true, dependencies }));
      // Expo's list includes tooling (jest-expo, react-server-dom-webpack) whose peer ranges disagree with the SDK's own
      // React pin. Every listed package is installed at Expo's version; npm just does not re-resolve their peers.
      await runExpoNpm(next, ['install', ...peers === 'skip' ? ['--legacy-peer-deps'] : []], { signal, timeout: 180_000 })
        .catch((error: Error) => { throw new Error('Could not install Expo preview dependencies. ' + error.message, { cause: error.cause }); });
    };
    await npm(expoDependencies, 'strict');
    // Expo Go ships the native side of these. Cache the JS packages at the versions the installed SDK lists.
    const bundled = await readBundledModules(nextModules);
    await npm({ ...expoDependencies, ...expoGoDependencies(bundled, core) }, 'skip');
    await removeNativeLibraries(nextModules, signal);
    if (!await sdkReady(nextModules)) throw new Error('Expo preview setup did not install all required Expo Go packages.');
    signal.throwIfAborted();
    await writeFile(join(next, '.installed'), '');
    await activateExpoSdk(next, sdk);
  }

  /** Only the Expo download below calls this, for Preview or phone_qr. No build can install. */
  function installApproved(requestSignal: AbortSignal) {
    const signal = AbortSignal.any([shutdown.signal, requestSignal]);
    return waitForExpoLock({ lockPath: join(work, sdkInstallLock), signal, timeoutMs: Infinity, run: () => install(signal) });
  }

  type ExpoKind = 'expo' | 'linked';
  // A download outlives the request that started it; only shutdown stops it. A failure stays until retried.
  const downloads = new Map<ExpoKind, { done: Promise<void>; error?: string; waiting: Map<string, () => void> }>();
  /** A once-complete copy of this kind: another Expo version, or one now missing a package. */
  async function earlierCopy(kind: ExpoKind) {
    const folder = kind === 'linked' ? /^linked-sdk-\d+\.\d+\.\d+$/ : /^sdk-\d+\.\d+\.\d+$/;
    const names = await readdir(work).catch(() => [] as string[]);
    for (const name of names) if (folder.test(name) && await exists(join(work, name, '.installed'))) return true;
    return false;
  }
  /** Starts the download, or joins the one running. Each app that asked hears once when it finishes. */
  function startDownload(kind: ExpoKind, id: string, onInstalled: () => void) {
    let download = downloads.get(kind);
    if (!download || download.error !== undefined) {
      const started: NonNullable<typeof download> = { done: Promise.resolve(), waiting: new Map() };
      const signal = new AbortController().signal;
      started.done = (async () => {
        const earlier = await earlierCopy(kind);
        try { await (kind === 'linked' ? linked.installApproved(signal) : installApproved(signal)); }
        catch (error) {
          const kept = earlier && !(error instanceof ExpoSdkRollbackError);
          if (!shutdown.signal.aborted) hostPorts.reporter?.record({ error, step: 'Download Expo', operation: 'jenzi.preview' });
          started.error = (kept ? 'Expo could not be updated. The earlier copy was left as it was. ' : '') + (error as Error).message;
          return;
        }
        downloads.delete(kind);
        for (const tell of started.waiting.values()) tell();
      })();
      downloads.set(kind, download = started);
    }
    download.waiting.set(id, onInstalled);
    return download;
  }
  async function downloadStatus(kind: ExpoKind): Promise<ExpoDownloadStatus> {
    const download = downloads.get(kind);
    if (download && download.error === undefined) return { state: 'downloading' };
    if (await (kind === 'linked' ? linked.installed() : installed())) return { state: 'installed' };
    return download?.error === undefined ? { state: 'needed' } : { state: 'failed', message: download.error };
  }
  const expoDownload = { start: startDownload, status: downloadStatus, current: (kind: ExpoKind) => downloads.get(kind) };

  async function removeApp(id: string, permanent: boolean) {
    let failed = false;
    try { await phone.stop(id); }
    catch (error) { failed = true; throw error; }
    finally {
      try {
        linked.revoke(id, permanent);
        await cache.removeApp(id);
        if (permanent) await phone.removeCache(id);
      } catch (cleanup) {
        if (!failed) throw cleanup;
        console.error('Could not clear the preview of a removed app.', cleanup);
      }
    }
  }

  const restoreFailed = (error: unknown) =>
    hostPorts.reporter?.record({ error, step: 'Restore a saved React preview', operation: 'jenzi.preview' });
  const restoreReact = (isLiveReact: (id: string) => Promise<boolean>) =>
    cache.restoreReact(isLiveReact, restoreFailed).catch((error: unknown) => { restoreFailed(error); throw error; });

  return { linked, phone, installed, installApproved, expoDownload, goModules, sharedPackages, sharedRequirements, openView: cache.openView, restoreReact, removeApp, tidy, async close() {
    await tidy.close();
    await phone.close();
    await linked.close();
    shutdown.abort();
    await cache.close();
  } };
}

export interface ExpoPreviewRuntime<Board extends { tasks: readonly unknown[] }> extends ReturnType<typeof createExpoPreview<Board>> {}
