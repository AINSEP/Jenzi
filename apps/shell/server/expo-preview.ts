import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { stripControlSequences } from '@jini-ai/core/text';
import { execFileBuffered } from '@jini-ai/platform/shell';
import { preview as serveStatic, type PreviewServer } from 'vite';
import type { Files } from '../src/shared/contracts.ts';
import { startEmbeddedVite } from './embedded-vite.ts';
import { createExpoCache, exists, expoRegistry, ExpoSetupRequired, exportBytes, maxExportCacheBytes, waitForExpoLock } from './expo-cache.ts';
import { createPhonePreview } from './expo-phone.ts';
import { createLinkedPreview } from './linked.ts';
import { expoAppFiles, expoDependencies } from './starter.ts';

const host = '127.0.0.1';
const previewPorts = [5413, 5414, 5415, 5416, 5417, 5418, 5419];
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
export function createExpoPreview(dataDir: string, shellOrigin: string) {
  const work = join(dataDir, 'expo');
  const sdk = join(work, 'sdk-' + expoDependencies.expo);
  const cache = createExpoCache(work);
  const linked = createLinkedPreview({ dataDir, shellOrigin, cache });
  const phone = createPhonePreview({ dataDir, expoModules: join(sdk, 'node_modules'), metroConfig });
  const shutdown = new AbortController();
  const lifecycle = process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {};
  let listener: Promise<PreviewServer> | undefined;

  async function listen() {
    for (const port of previewPorts) {
      const origin = 'http://' + host + ':' + port;
      // Export files may run scripts inside the phone iframe. Only the preview origin can supply assets.
      const csp = "default-src 'none'; sandbox allow-scripts; frame-ancestors " + shellOrigin
        + "; script-src 'unsafe-inline' " + origin + "; style-src 'unsafe-inline' " + origin
        + '; img-src data: blob: ' + origin + '; font-src data: ' + origin + "; base-uri 'none'; form-action 'none'";
      try {
        return await startEmbeddedVite(() => serveStatic({
          configFile: false, root: work, publicDir: false, appType: 'mpa', build: { outDir: cache.directory },
          preview: { host, port, strictPort: true, cors: false,
            headers: { 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff' } },
        }));
      } catch (error) {
        if (!(error instanceof Error && error.message.includes('already in use'))) throw error;
      }
    }
    throw new Error('Expo Preview needs a free port between 5413 and 5419.');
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
        const diagnostic = lines.find((line) => /\bSyntaxError:|Unable to resolve|\bTransformError:/.test(line))
          ?? lines.find((line) => /\bError:/.test(line)) ?? result.error?.message;
        // Expo prints a long stack after the source diagnostic. Show the useful line without the staging path.
        const detail = diagnostic?.trim().replaceAll(stage + '/', '').replaceAll(sdk + '/', '').slice(0, 700);
        throw new Error(detail ? `Expo web export failed. ${detail}` : 'Expo web export failed.');
      }
      const distribution = join(stage, 'dist');
      const bytes = await exportBytes(distribution);
      if (bytes > maxExportCacheBytes) throw new Error('The Expo export exceeds the 64 MiB preview cache budget.');
      if (!await exists(join(distribution, 'index.html'))) throw new Error('Expo did not produce a web index.');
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
    const hash = createHash('sha256').update(JSON.stringify([expoAppFiles, metroConfig, source])).digest('hex').slice(0, 24);
    const key = id + '/' + hash;
    const url = await exportUrl(key);
    const reservation = await cache.reserve(key, signal) ?? await build(source, key, signal);
    return { ...reservation, url };
  }

  async function exportUrl(key: string) {
    const server = await (listener ??= listen().catch((error: unknown) => { listener = undefined; throw error; }));
    return new URL('/' + key + '/index.html', server.resolvedUrls!.local[0]).href;
  }

  return { render, linked, phone, installed, installApproved, openView: cache.openView, async lastGood(id: string) {
    const good = await cache.lastGood(id);
    return good && { ...good, url: await exportUrl(good.key) };
  }, async close() {
    await linked.close();
    shutdown.abort();
    try { await cache.close(); }
    finally { if (listener) await (await listener).close(); }
  } };
}
