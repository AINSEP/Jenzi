import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { stripControlSequences } from '@jini-ai/core/text';
import { execFileBuffered } from '@jini-ai/platform/shell';
import { withFileLock } from '@jini-ai/platform/fs';
import { preview as serveStatic, type PreviewServer } from 'vite';
import { appIdPattern, type Files } from '../src/shared/contracts.ts';
import { expoAppFiles, expoDependencies } from './starter.ts';

const host = '127.0.0.1';
const previewPorts = [5413, 5414, 5415, 5416, 5417, 5418, 5419];
const maxExportCacheBytes = 64 * 1024 * 1024;
const exportHashPattern = /^[a-f0-9]{24}$/;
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

async function exists(path: string) {
  try { await access(path); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Count logical bytes in a static export without following directory or file links. */
async function exportBytes(root: string): Promise<number> {
  let bytes = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) bytes += await exportBytes(path);
    else if (entry.isFile()) bytes += (await stat(path)).size;
  }
  return bytes;
}

/** Export trusted scaffolding and project source through Expo, then serve the static output on loopback. */
export function createExpoPreview(dataDir: string, shellOrigin: string) {
  const work = join(dataDir, 'expo');
  const sdk = join(work, 'sdk-' + expoDependencies.expo);
  const exportsDir = join(work, 'exports');
  const shutdown = new AbortController();
  const lifecycle = process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {};
  let listener: Promise<PreviewServer> | undefined;

  /** Trim all apps under the shared build lock, leaving room for the incoming export. */
  async function pruneExports(appDir: string, keep: string, incomingBytes: number) {
    const apps = await readdir(exportsDir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    const exports: { app: string; path: string; modified: number; bytes: number }[] = [];
    let total = incomingBytes;
    for (const app of apps) {
      if (!app.isDirectory() || !appIdPattern.test(app.name)) continue;
      const directory = join(exportsDir, app.name);
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (!entry.isDirectory() || !exportHashPattern.test(entry.name)) continue;
        const path = join(directory, entry.name);
        const bytes = await exportBytes(path);
        total += bytes;
        exports.push({ app: directory, path, bytes, modified: (await stat(path)).mtimeMs });
      }
    }
    exports.sort((a, b) => a.modified - b.modified || a.path.localeCompare(b.path));
    let previous = exports.filter((entry) => entry.app === appDir && entry.path !== keep).length;
    for (const entry of exports) {
      if (entry.path === keep) continue;
      if (total <= maxExportCacheBytes && (entry.app !== appDir || previous <= 1)) continue;
      await rm(entry.path, { recursive: true, force: true });
      total -= entry.bytes;
      if (entry.app === appDir) previous--;
    }
  }

  async function listen() {
    for (const port of previewPorts) {
      const origin = 'http://' + host + ':' + port;
      // Export files may run scripts inside the phone iframe. Only the preview origin can supply assets.
      const csp = "default-src 'none'; sandbox allow-scripts; frame-ancestors " + shellOrigin
        + "; script-src 'unsafe-inline' " + origin + "; style-src 'unsafe-inline' " + origin
        + '; img-src data: blob: ' + origin + '; font-src data: ' + origin + "; base-uri 'none'; form-action 'none'";
      try {
        return await serveStatic({
          configFile: false, root: work, publicDir: false, appType: 'mpa', build: { outDir: exportsDir },
          preview: { host, port, strictPort: true, cors: false,
            headers: { 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff' } },
        });
      } catch (error) {
        if (!(error instanceof Error && error.message.includes('already in use'))) throw error;
      }
    }
    throw new Error('Expo Preview needs a free port between 5413 and 5419.');
  }

  async function install(signal: AbortSignal) {
    const marker = join(sdk, '.installed');
    if (await exists(marker) && await exists(join(sdk, 'node_modules', 'expo', 'bin', 'cli'))) return;
    await mkdir(sdk, { recursive: true });
    await writeFile(join(sdk, 'package.json'), JSON.stringify({ name: 'jenzi-expo-preview', private: true, dependencies: expoDependencies }));
    const result = await execFileBuffered('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', join(work, 'npm-cache')], {
      cwd: sdk, signal, timeout: 90_000,
    });
    if (!result.ok) {
      const detail = result.error && 'code' in result.error && result.error.code === 'ENOENT'
        ? 'Install Node.js with npm and make npm available on PATH.' : result.stderr.trim().slice(-1000) || result.error?.message;
      throw new Error('Could not install Expo preview dependencies. ' + detail);
    }
    await writeFile(marker, '');
  }

  async function build(files: Files, base: string, destination: string, signal: AbortSignal) {
    signal.throwIfAborted();
    await install(signal);
    const cacheTemp = join(work, 'tmp');
    await mkdir(cacheTemp, { recursive: true });
    const stage = await mkdtemp(join(sdk, 'build-'));
    try {
      const config = JSON.parse(expoAppFiles['app.json']);
      config.expo.experiments = { baseUrl: base };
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
      await pruneExports(dirname(destination), destination, bytes);
      await mkdir(dirname(destination), { recursive: true });
      await rename(distribution, destination);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }

  async function render(id: string, files: Files, requestSignal: AbortSignal) {
    const signal = AbortSignal.any([shutdown.signal, requestSignal]);
    const source = Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith('src/')).sort(([a], [b]) => a.localeCompare(b)));
    const hash = createHash('sha256').update(JSON.stringify([expoAppFiles, metroConfig, source])).digest('hex').slice(0, 24);
    const appExports = join(exportsDir, id);
    const destination = join(appExports, hash);
    const index = join(destination, 'index.html');
    const base = '/' + id + '/' + hash;
    await withFileLock({ lockPath: join(work, 'build.lock'), run: async () => {
      signal.throwIfAborted();
      if (await exists(index)) {
        if (await exportBytes(destination) <= maxExportCacheBytes) return pruneExports(appExports, destination, 0);
        await rm(destination, { recursive: true, force: true });
      } else {
        // An incomplete export cannot be served or replaced by rename.
        await rm(destination, { recursive: true, force: true });
      }
      await build(source, base, destination, signal);
    } }, { createParent: true, timeoutMs: 15_000 });
    signal.throwIfAborted();
    const server = await (listener ??= listen().catch((error: unknown) => { listener = undefined; throw error; }));
    return new URL(base + '/index.html', server.resolvedUrls!.local[0]).href;
  }

  async function hasExport(url: string) {
    const [, id, hash, file] = new URL(url).pathname.split('/');
    return file === 'index.html' && appIdPattern.test(id) && exportHashPattern.test(hash)
      && await exists(join(exportsDir, id, hash, file));
  }

  return { render, hasExport, async close() {
    shutdown.abort();
    if (listener) await (await listener).close();
  } };
}
