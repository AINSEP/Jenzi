import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { stripControlSequences } from '@jini-ai/core/text';
import { execFileBuffered } from '@jini-ai/platform/shell';
import type { ExpoHost, PreviewPortPlan } from './expo-host.ts';
import { createExpoCache, exists, expoRegistry, ExpoSetupRequired, exportBytes, maxExportCacheBytes, waitForExpoLock } from './expo-cache.ts';
import { createPhonePreview } from './expo-phone.ts';
import { createLinkedPreview, type LinkedPreviewListeners } from './linked.ts';
type Files = Record<string, string>;

const host = '127.0.0.1';
export class ExpoWebExportFailure extends Error {}

const metroConfig = [
  "const { getDefaultConfig } = require('expo/metro-config');",
  "const { dirname, resolve, sep } = require('node:path');",
  'const config = getDefaultConfig(__dirname);',
  "config.watchFolders = [resolve(__dirname, '..', 'node_modules')];",
  "const src = resolve(__dirname, 'src') + sep;",
  "const allowed = new Set(['react', 'react/jsx-runtime', 'react-native', 'expo']);",
  'const upstream = config.resolver.resolveRequest;',
  'config.resolver.resolveRequest = (context, name, platform) => {',
  "  const nativeWebExport = /^react-native-web\\/dist\\/exports\\/[A-Za-z][A-Za-z0-9]*$/.test(name);",
  '  if (context.originModulePath.startsWith(src) && !allowed.has(name) && !nativeWebExport) {',
  "    if (!/^\\.{1,2}\\//.test(name) || !resolve(dirname(context.originModulePath), name).startsWith(src)) {",
  "      throw new Error('Unsupported Expo import: ' + name);",
  '    }',
  '  }',
  '  return (upstream ?? context.resolveRequest)(context, name, platform);',
  '};',
  'module.exports = config;',
].join('\n');

/** Export trusted scaffolding and project source through Expo, then serve the static output on loopback. */
export function createExpoPreview<Board extends { tasks: readonly unknown[] }>(dataDir: string, shellOrigin: string, portPlan: PreviewPortPlan,
  { expoAppFiles, expoDependencies }: { expoAppFiles: Files; expoDependencies: Record<string, string> & { expo: string } },
  hostPorts: ExpoHost<Board>, linkedPreview?: LinkedPreviewListeners) {
  const { serveStatic, runPhone, enableStaticPreviewStorage, isAppId } = hostPorts;
  const work = join(dataDir, 'expo');
  const sdk = join(work, 'sdk-' + expoDependencies.expo);
  const cache = createExpoCache(work, isAppId, hostPorts.shellStaticRoot);
  const linked = createLinkedPreview({ dataDir, shellOrigin, cache, portPlan, listeners: linkedPreview, expoVersion: expoDependencies.expo, host: hostPorts });
  const phone = createPhonePreview({ dataDir, expoModules: join(sdk, 'node_modules'), metroConfig, runPhone, expoAppFiles, expoVersion: expoDependencies.expo });
  const shutdown = new AbortController();
  const lifecycle = process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {};
  let listener: ReturnType<typeof listen> | undefined;

  function listen() {
    return portPlan.bind('Expo preview', (port) => {
      const origin = 'http://' + host + ':' + port;
      // Export files may run scripts inside the phone iframe. Only the preview origin can supply assets.
      const csp = "default-src 'none'; sandbox allow-scripts; frame-ancestors " + shellOrigin
        + "; script-src 'unsafe-inline' " + origin + "; style-src 'unsafe-inline' " + origin
        + '; img-src data: blob: ' + origin + '; font-src data: ' + origin + "; base-uri 'none'; form-action 'none'";
      return serveStatic({
        configFile: false, root: work, publicDir: false, appType: 'mpa', build: { outDir: cache.directory },
        preview: { host, port, strictPort: true, cors: false,
          headers: { 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff' } },
      });
    });
  }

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

  async function build(files: Files, key: string, signal: AbortSignal) {
    if (!await installed()) throw new ExpoSetupRequired();
    const cacheTemp = join(work, 'tmp');
    await mkdir(cacheTemp, { recursive: true });
    const stage = await mkdtemp(join(sdk, 'build-'));
    try {
      const config = JSON.parse(expoAppFiles['app.json']);
      config.expo.experiments = { baseUrl: '/' + key };
      await Promise.all(Object.entries({ ...files, ...expoAppFiles, 'app.json': JSON.stringify(config), 'metro.config.js': metroConfig })
        .map(async ([path, content]) => {
          const target = join(stage, path);
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, content);
        }));
      const result = await execFileBuffered(process.execPath, [
        join(sdk, 'node_modules', 'expo', 'bin', 'cli'), 'export', '--platform', 'web', '--max-workers', '2',
      ], { cwd: stage, signal, timeout: 55_000, env: {
        PATH: process.env.PATH, TMPDIR: cacheTemp, ...lifecycle,
        CI: '1', EXPO_OFFLINE: '1', EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1',
      } });
      signal.throwIfAborted();
      if (!result.ok) {
        const lines = stripControlSequences({ text: `${result.stderr}\n${result.stdout}` }).split('\n');
        const sourceDiagnostic = lines.find((line) => /\bSyntaxError:|Unable to resolve|\bTransformError:|Unsupported Expo import:/.test(line));
        const diagnostic = sourceDiagnostic ?? lines.find((line) => /\bError:/.test(line)) ?? result.error?.message;
        // Expo prints a long stack after the source diagnostic. Show the useful line without the staging path.
        const detail = diagnostic?.trim().replaceAll(stage + '/', '').replaceAll(sdk + '/', '').slice(0, 700);
        const message = detail ? `Expo web export failed. ${detail}` : 'Expo web export failed.';
        // Generic process errors, including a Node bootstrap failure with exit code 1, aren't source diagnostics.
        if (typeof result.code === 'number' && result.code > 0 && sourceDiagnostic &&
            !lines.some(line => /^Node\.js v\d/.test(line.trim()))) throw new ExpoWebExportFailure(message);
        throw new Error(message);
      }
      const distribution = join(stage, 'dist');
      const index = join(distribution, 'index.html');
      if (!await exists(index)) throw new Error('Expo did not produce a web index.');
      await writeFile(index, enableStaticPreviewStorage(await readFile(index, 'utf8')));
      const bytes = await exportBytes(distribution);
      if (bytes > maxExportCacheBytes) throw new Error('The Expo export exceeds the 64 MiB preview cache budget.');
      return (await cache.reserve(key, signal, { path: distribution, bytes }))!;
    } finally {
      await rm(stage, { recursive: true, force: true }).catch((error) => {
        console.warn('[Jenzi] Could not remove an Expo build stage.', (error as NodeJS.ErrnoException).code);
      });
    }
  }

  async function render(id: string, files: Files, requestSignal: AbortSignal) {
    const signal = AbortSignal.any([shutdown.signal, requestSignal]);
    const source = Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith('src/')).sort(([a], [b]) => a.localeCompare(b)));
    const hash = createHash('sha256').update(JSON.stringify([expoAppFiles, metroConfig, 'preview-storage-v1', source])).digest('hex').slice(0, 24);
    const key = id + '/' + hash;
    const url = await exportUrl(key);
    const reservation = await cache.reserve(key, signal) ?? await build(source, key, signal);
    return { ...reservation, url };
  }

  async function exportUrl(key: string) {
    const { port } = await (listener ??= listen().catch((error: unknown) => { listener = undefined; throw error; }));
    return 'http://' + host + ':' + port + '/' + key + '/index.html';
  }

  async function removeApp(id: string, permanent: boolean) {
    try { await phone.stop(id); }
    finally {
      linked.revoke(id, permanent);
      await cache.removeApp(id);
    }
  }

  return { render, linked, phone, installed, installApproved, openView: cache.openView, restoreReact: cache.restoreReact, removeApp, async lastGood(id: string) {
    const good = await cache.lastGood(id);
    return good && { ...good, url: await exportUrl(good.key) };
  }, async close() {
    await linked.close();
    shutdown.abort();
    try { await cache.close(); }
    finally {
      if (listener) await listener.then(({ value, release }) => value.close().finally(release), () => {});
    }
  } };
}

export interface ExpoPreviewRuntime<Board extends { tasks: readonly unknown[] }> extends ReturnType<typeof createExpoPreview<Board>> {}
