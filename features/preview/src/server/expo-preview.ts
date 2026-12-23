import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileBuffered } from '@jini-ai/platform/shell';
import type { ExpoHost, PreviewPortPlan } from './expo-host.ts';
import { createExpoCache, dependenciesInstalled, exists, expoInstallEnv, expoRegistry, waitForExpoLock } from './expo-cache.ts';
import { expoGoDependencies, readBundledModules, sdkPackages, withSdkPeers } from './expo-go-modules.ts';
import { createPhonePreview } from './expo-phone.ts';
import { createLinkedPreview, type LinkedPreviewListeners } from './linked.ts';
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
  const cache = createExpoCache(work, isAppId, hostPorts.shellStaticRoot);
  const phone = createPhonePreview({ dataDir, expoModules: join(sdk, 'node_modules'), expoDependencies,
    metroConfig, runPhone, expoAppFiles, expoFacesFiles, reporter: hostPorts.reporter });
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
  async function sdkReady() {
    if (!await exists(join(nodeModules, 'expo', 'bin', 'cli'))) return false;
    const bundled = await readBundledModules(nodeModules);
    // A missing catalog must not make an interrupted install look like a complete SDK with zero modules.
    if (!bundled || typeof bundled !== 'object' || Array.isArray(bundled) || !Object.keys(bundled).length) return false;
    return dependenciesInstalled(nodeModules, [...core, ...Object.keys(expoGoDependencies(bundled, core))]);
  }
  const installed = async () => await exists(marker) && sdkReady();
  const linked = createLinkedPreview({ dataDir, shellOrigin, cache, portPlan, listeners: linkedPreview,
    expoVersion: expoDependencies.expo, host: hostPorts, sharedSdk: { installed, installApproved } });

  async function install(signal: AbortSignal) {
    if (await installed()) return;
    signal.throwIfAborted();
    await mkdir(sdk, { recursive: true });
    // An older SDK (before @expo/ui) stays unusable until this install finishes.
    await rm(marker, { force: true });
    const npm = async (dependencies: Record<string, string>, peers: 'strict' | 'skip') => {
      await writeFile(join(sdk, 'package.json'), JSON.stringify({ name: 'jenzi-expo-preview', private: true, dependencies }));
      // Expo's list includes tooling (jest-expo, react-server-dom-webpack) whose peer ranges disagree with the SDK's own
      // React pin. Every listed package is installed at Expo's version; npm just does not re-resolve their peers.
      const result = await execFileBuffered('npm', ['install', '--registry', expoRegistry, '--ignore-scripts', '--no-audit', '--no-fund',
        ...peers === 'skip' ? ['--legacy-peer-deps'] : [], '--cache', join(work, 'npm-cache')], {
        cwd: sdk, env: expoInstallEnv(sdk), signal, timeout: 180_000,
      });
      if (!result.ok) {
        const detail = result.error && 'code' in result.error && result.error.code === 'ENOENT'
          ? 'Install Node.js with npm and make npm available on PATH.' : result.stderr.trim().slice(-1000) || result.error?.message;
        throw new Error('Could not install Expo preview dependencies. ' + detail);
      }
    };
    await npm(expoDependencies, 'strict');
    // Expo Go ships the native side of these. Cache the JS packages at the versions the installed SDK lists.
    const bundled = await readBundledModules(nodeModules);
    await npm({ ...expoDependencies, ...expoGoDependencies(bundled, core) }, 'skip');
    if (!await sdkReady()) throw new Error('Expo preview setup did not install all required Expo Go packages.');
    signal.throwIfAborted();
    await writeFile(marker, '');
  }

  /** Only the browser's single-use confirmation handler calls this. No build can install. */
  function installApproved(requestSignal: AbortSignal) {
    const signal = AbortSignal.any([shutdown.signal, requestSignal]);
    return waitForExpoLock({ lockPath: join(work, 'sdk-install.lock'), signal, timeoutMs: Infinity, run: () => install(signal) });
  }

  async function removeApp(id: string, permanent: boolean) {
    try { await phone.stop(id); }
    finally {
      linked.revoke(id, permanent);
      await cache.removeApp(id);
      if (permanent) await phone.removeCache(id);
    }
  }

  return { linked, phone, installed, installApproved, goModules, sharedPackages, sharedRequirements, openView: cache.openView, restoreReact: cache.restoreReact, removeApp, async close() {
    await phone.close();
    await linked.close();
    shutdown.abort();
    await cache.close();
  } };
}

export interface ExpoPreviewRuntime<Board extends { tasks: readonly unknown[] }> extends ReturnType<typeof createExpoPreview<Board>> {}
