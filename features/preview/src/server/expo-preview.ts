import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExpoDownloadStatus } from '../contract.ts';
import type { ExpoHost, PreviewPortPlan } from './expo-host.ts';
import { createExpoCache, ExpoSdkRollbackError, exists } from './expo-cache.ts';
import { withSdkPeers } from './expo-go-modules.ts';
import { createPhonePreview } from './expo-phone.ts';
import { createLinkedPreview, type LinkedPreviewListeners } from './linked.ts';
import { createExpoSdk } from './expo-sdk.ts';
import { createExpoTidy } from './expo-storage.ts';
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
  const sdk = createExpoSdk(work, expoDependencies, () => void tidy.run());
  const cache = createExpoCache(work, isAppId, hostPorts.shellStaticRoot);
  const phone = createPhonePreview({ dataDir, sdk, expoDependencies,
    metroConfig, runPhone, metroFetch: hostPorts.metroFetch, expoAppFiles, expoFacesFiles, reporter: hostPorts.reporter, onEnded: () => void tidy.run() });
  const shutdown = new AbortController();

  const { installed, catalog, goModules } = sdk;
  /**
   * What an export of an app using `names` must declare from the shared SDK, at the versions sharedPackages reports.
   * A package's peers and exact version are known only once it is there, so this fetches what is missing. Before the
   * owner accepted the Expo download there is nothing to read: the catalog's ranges are used and nothing is fetched.
   */
  async function sharedRequirements(names: readonly string[]) {
    await addPackages(names);
    const needed = await withSdkPeers(await sdk.modules(), names, await catalog());
    const packages = await sharedPackages(needed);
    return Object.fromEntries(needed.map(name => [name, packages[name]!]));
  }
  /** Fetches the catalog packages among `names` that are not there yet, once the owner has accepted the Expo download. */
  async function addPackages(names: readonly string[], signal: AbortSignal = shutdown.signal) {
    if (await installed()) await sdk.add(names, AbortSignal.any([signal, shutdown.signal]));
  }
  /** Every package of the catalog: the installed version for `names`, and Expo's range for the rest or when not installed. */
  async function sharedPackages(names: readonly string[]) {
    const nodeModules = await sdk.modules();
    const packages = await catalog();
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
  const linked = createLinkedPreview({ dataDir, shellOrigin, cache, portPlan, listeners: linkedPreview,
    expoVersion: expoDependencies.expo, host: hostPorts, sharedSdk: { installed, installApproved } });
  const tidy = createExpoTidy({ work, version: expoDependencies.expo, sdk, reporter: hostPorts.reporter,
    linked: { installed: linked.starterInstalled, shrink: linked.shrink } });

  /** Only the Expo download below calls this, for Preview or phone_qr. No build can install. */
  function installApproved(requestSignal: AbortSignal) {
    return sdk.install(AbortSignal.any([shutdown.signal, requestSignal]));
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
        void tidy.run();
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

  return { linked, phone, installed, installApproved, expoDownload, goModules, sharedPackages, sharedRequirements, addPackages, sdkModules: sdk.modules, openView: cache.openView, restoreReact, removeApp, tidy, async close() {
    await tidy.close();
    await phone.close();
    await linked.close();
    shutdown.abort();
    await cache.close();
  } };
}

export interface ExpoPreviewRuntime<Board extends { tasks: readonly unknown[] }> extends ReturnType<typeof createExpoPreview<Board>> {}
