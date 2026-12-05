import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { stripControlSequences } from '@jini-ai/core/text';
import { execFileBuffered } from '@jini-ai/platform/shell';
import { withFileLock } from '@jini-ai/platform/fs';
import { preview as serveStatic, type PreviewServer } from 'vite';
import type { Files } from '../src/shared/contracts.ts';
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

async function exists(path: string) {
  try { await access(path); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Export trusted scaffolding and project source through Expo, then serve the static output on loopback. */
export function createExpoPreview(dataDir: string, shellOrigin: string) {
  const work = join(dataDir, 'expo');
  const sdk = join(work, 'sdk-' + expoDependencies.expo);
  const exportsDir = join(work, 'exports');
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
      await mkdir(dirname(destination), { recursive: true });
      await rename(join(stage, 'dist'), destination);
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
    if (!(await exists(index))) {
      await withFileLock({ lockPath: join(work, 'build.lock'), run: async () => {
        if (await exists(index)) return;
        await build(source, base, destination, signal);
        const older = (await readdir(appExports)).filter((entry) => /^[a-f0-9]{24}$/.test(entry) && entry !== hash);
        // Keep the preceding export available while open frames load its assets.
        if (older.length > 1) {
          const candidates = await Promise.all(older.map(async (entry) => {
            const path = join(appExports, entry);
            return { path, modified: (await stat(path)).mtimeMs };
          }));
          candidates.sort((a, b) => b.modified - a.modified);
          await Promise.all(candidates.slice(1).map(({ path }) => rm(path, { recursive: true, force: true })));
        }
      } }, { createParent: true, timeoutMs: 15_000 });
    }
    signal.throwIfAborted();
    const server = await (listener ??= listen().catch((error: unknown) => { listener = undefined; throw error; }));
    return new URL(base + '/index.html', server.resolvedUrls!.local[0]).href;
  }

  return { render, async close() {
    shutdown.abort();
    if (listener) await (await listener).close();
  } };
}
