import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileBuffered } from '@jini-ai/platform/shell';
import type { ExpoHost, PreviewPortPlan } from './expo-host.ts';
import { createExpoCache, exists, expoRegistry, waitForExpoLock } from './expo-cache.ts';
import { createPhonePreview } from './expo-phone.ts';
import { createLinkedPreview, type LinkedPreviewListeners } from './linked.ts';
type Files = Record<string, string>;

const metroConfig = [
  "const { getDefaultConfig } = require('expo/metro-config');",
  "const { dirname, resolve, sep } = require('node:path');",
  'const config = getDefaultConfig(__dirname);',
  "config.watchFolders = [resolve(__dirname, '..', 'node_modules')];",
  "const src = resolve(__dirname, 'src') + sep;",
  "const allowed = new Set(['react', 'react/jsx-runtime', 'react-native', 'expo']);",
  'const upstream = config.resolver.resolveRequest;',
  'config.resolver.resolveRequest = (context, name, platform) => {',
  '  if (context.originModulePath.startsWith(src) && !allowed.has(name)) {',
  "    if (!/^\\.{1,2}\\//.test(name) || !resolve(dirname(context.originModulePath), name).startsWith(src)) {",
  "      throw new Error('Unsupported Expo import: ' + name);",
  '    }',
  '  }',
  '  return (upstream ?? context.resolveRequest)(context, name, platform);',
  '};',
  'module.exports = config;',
].join('\n');

/** Install the approved Expo SDK once and serve phone previews from it. Jenzi never exports Expo apps for the web. */
export function createExpoPreview<Board extends { tasks: readonly unknown[] }>(dataDir: string, shellOrigin: string, portPlan: PreviewPortPlan,
  { expoAppFiles, expoDependencies }: { expoAppFiles: Files; expoDependencies: Record<string, string> & { expo: string } },
  hostPorts: ExpoHost<Board>, linkedPreview?: LinkedPreviewListeners) {
  const { runPhone, isAppId } = hostPorts;
  const work = join(dataDir, 'expo');
  const sdk = join(work, 'sdk-' + expoDependencies.expo);
  const cache = createExpoCache(work, isAppId, hostPorts.shellStaticRoot);
  const linked = createLinkedPreview({ dataDir, shellOrigin, cache, portPlan, listeners: linkedPreview, expoVersion: expoDependencies.expo, host: hostPorts });
  const phone = createPhonePreview({ dataDir, expoModules: join(sdk, 'node_modules'), metroConfig, runPhone, expoAppFiles });
  const shutdown = new AbortController();

  const marker = join(sdk, '.installed');
  const installed = async () => await exists(marker) && await exists(join(sdk, 'node_modules', 'expo', 'bin', 'cli'));

  async function install(signal: AbortSignal) {
    if (await installed()) return;
    signal.throwIfAborted();
    await mkdir(sdk, { recursive: true });
    await writeFile(join(sdk, 'package.json'), JSON.stringify({ name: 'jenzi-expo-preview', private: true, dependencies: expoDependencies }));
    const result = await execFileBuffered('npm', ['install', '--registry', expoRegistry, '--ignore-scripts', '--no-audit', '--no-fund', '--cache', join(work, 'npm-cache')], {
      cwd: sdk, signal, timeout: 90_000,
    });
    if (!result.ok) {
      const detail = result.error && 'code' in result.error && result.error.code === 'ENOENT'
        ? 'Install Node.js with npm and make npm available on PATH.' : result.stderr.trim().slice(-1000) || result.error?.message;
      throw new Error('Could not install Expo preview dependencies. ' + detail);
    }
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
    }
  }

  return { linked, phone, installed, installApproved, openView: cache.openView, restoreReact: cache.restoreReact, removeApp, async close() {
    await linked.close();
    shutdown.abort();
    await cache.close();
  } };
}

export interface ExpoPreviewRuntime<Board extends { tasks: readonly unknown[] }> extends ReturnType<typeof createExpoPreview<Board>> {}
