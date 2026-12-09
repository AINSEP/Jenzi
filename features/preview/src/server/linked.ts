import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileBuffered } from '@jini-ai/platform/shell';
import { transform } from 'esbuild';
import { parseAst } from 'vite';
import type { ActiveLinkedExport, LinkedPreviewListeners, PreviewArtifact } from '../contract.ts';
import type { ExpoHost, PreviewPortPlan } from './expo-host.ts';
import { exists, expoRegistry, ExpoSetupRequired, exportBytes, linkedBindingFile, maxExportCacheBytes, waitForExpoLock, type createExpoCache } from './expo-cache.ts';
type Files = Record<string, string>;

const webBuilder = fileURLToPath(new URL('./linked-web-build.mjs', import.meta.url));
type Loopback = '127.0.0.1' | '::1';
export type { LinkedPreviewListeners } from '../contract.ts';
const loopbackOrigin = (host: Loopback, port: number) => `http://${host === '::1' ? '[::1]' : host}:${port}`;
const unavailable = 'Linked preview unavailable. Its saved export could not be verified.';
const conflict = 'Linked preview port conflict. Close the other listener and restart Jenzi.';
type Restored = { artifact: PreviewArtifact; record: ActiveLinkedExport } | { error: string };
function linkedBinding({ key, listeners, token, titleLimit }: Omit<ActiveLinkedExport, 'revision'>) {
  const { staticHost, staticPort, apiHost, apiPort } = listeners;
  return createHash('sha256').update(JSON.stringify([key, staticHost, staticPort, apiHost, apiPort, token, titleLimit])).digest('hex');
}
const pinned = ['package.json', 'package-lock.json', 'tsconfig.json', 'apps/web/index.html', 'apps/mobile/index.js',
  'apps/mobile/app.json', 'apps/mobile/package.json', 'apps/mobile/metro.config.cjs'] as const;
const relativeSource = /^(?:apps\/(?:web|mobile)\/src\/|packages\/core\/)(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:jsx?|tsx?|css|json)$/;

export function isLinkedSourcePath(path: string) { return relativeSource.test(path); }
export function isLinkedScaffold(path: string) { return pinned.some((entry) => entry === path); }

export async function linkedStarterFiles(template: string): Promise<Files> {
  async function walk(dir: string): Promise<string[]> {
    const entries = await readdir(dir, { withFileTypes: true });
    return (await Promise.all(entries.map((entry) => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? walk(path) : [relative(template, path)];
    }))).flat().filter(isLinkedSourcePath);
  }
  const sources = (await Promise.all(['apps/web/src', 'apps/mobile/src', 'packages/core'].map((part) => walk(join(template, part))))).flat();
  return Object.fromEntries(await Promise.all([...pinned, ...sources].map(async (path) => [path, await readFile(join(template, path), 'utf8')])));
}

const metro = `
const { getDefaultConfig } = require('expo/metro-config');
const { dirname, resolve, sep } = require('node:path');
const { realpathSync } = require('node:fs');
const root = resolve(__dirname, '../..');
const modules = realpathSync(resolve(root, 'node_modules'));
const source = [resolve(__dirname, 'src') + sep, resolve(root, 'packages/core') + sep];
const config = getDefaultConfig(__dirname);
config.watchFolders = [resolve(root, 'packages'), modules];
config.resolver.nodeModulesPaths = [modules];
const allowed = new Set(['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-native', 'react-native-safe-area-context']);
const previous = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  const from = context.originModulePath;
  if (source.some((prefix) => from.startsWith(prefix)) && !allowed.has(name)
    && !/^react-native-web\\/dist\\/exports\\/[A-Za-z][A-Za-z0-9]*$/.test(name)
    && !(/^\\.{1,2}\\//.test(name) && source.some((prefix) => resolve(dirname(from), name).startsWith(prefix)))) {
    throw new Error('Unsupported linked Expo import: ' + name);
  }
  return (previous ?? context.resolveRequest)(context, name, platform);
};
module.exports = config;
`;

type Cache = ReturnType<typeof createExpoCache>;
export class InvalidBoardCommand extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

type BoardRecord<Board> = { token?: string; board: Board; titleLimit: number };

/** Read the starter's declared rule as data, without evaluating agent-editable source in Jenzi. */
async function previewTitleLimit(files: Files): Promise<number> {
  const fail = () => new Error('The linked board needs maxTitleLength exported as an integer literal from 1 to 1000 in packages/core/logic.ts.');
  const source = files['packages/core/logic.ts'];
  if (!source) throw fail();
  const { code } = await transform(source, { loader: 'ts', format: 'esm' });
  const { body } = parseAst(code);
  const exported = body.some((node) => node.type === 'ExportNamedDeclaration' && !node.source &&
    node.specifiers.some(({ local, exported }) => local.type === 'Identifier' && local.name === 'maxTitleLength' &&
      exported.type === 'Identifier' && exported.name === 'maxTitleLength'));
  if (exported) for (const node of body) {
    if (node.type !== 'VariableDeclaration' || node.kind !== 'const') continue;
    for (const { id, init } of node.declarations) {
      if (id.type !== 'Identifier' || id.name !== 'maxTitleLength' || init?.type !== 'Literal' || typeof init.value !== 'number') continue;
      if (Number.isSafeInteger(init.value) && init.value >= 1 && init.value <= 1000) return init.value;
    }
  }
  throw fail();
}

export function createLinkedPreview<Board extends { tasks: readonly unknown[] }>({ dataDir, shellOrigin, cache, portPlan, listeners, expoVersion, host }: {
  dataDir: string; shellOrigin: string; cache: Cache; portPlan: PreviewPortPlan;
  listeners?: LinkedPreviewListeners; expoVersion: string; host: ExpoHost<Board>;
}) {
  const { linkedTemplate: template, linkedBoard, listenTcp, serveStatic, enableStaticPreviewStorage, previewErrorScript } = host;
  const { initialBoard, maxTitleLength, reduceBoard } = linkedBoard;
  const staticHost = listeners?.staticHost ?? '127.0.0.1';
  const apiHost = listeners?.apiHost ?? '127.0.0.1';
  const boards = new Map<string, BoardRecord<Board>>();
  const tokens = new Map<string, BoardRecord<Board>>();
  const published = new Set<string>();
  let pair: ReturnType<typeof listen> | undefined;
  let restoredEndpoints: LinkedPreviewListeners | undefined;
  const shutdown = new AbortController();
  const templateModules = join(template, 'node_modules');
  const batch = join(dataDir, 'expo', 'linked-sdk-' + expoVersion);
  const expoCli = 'expo/bin/cli';

  async function installedModules() {
    if (await exists(join(templateModules, expoCli))) return templateModules;
    if (await exists(join(batch, '.installed')) && await exists(join(batch, 'node_modules', expoCli))) {
      return join(batch, 'node_modules');
    }
  }

  function installApproved(requestSignal: AbortSignal) {
    const signal = AbortSignal.any([requestSignal, shutdown.signal]);
    return waitForExpoLock({ lockPath: batch + '.lock', signal, timeoutMs: Infinity, async run() {
      if (await installedModules()) return;
      signal.throwIfAborted();
      await mkdir(batch, { recursive: true });
      await Promise.all(['package.json', 'package-lock.json'].map(async (path) =>
        writeFile(join(batch, path), await readFile(join(template, path)))));
      const result = await execFileBuffered('npm', ['ci', '--registry', expoRegistry, '--ignore-scripts', '--no-audit', '--no-fund',
        '--cache', join(dataDir, 'expo', 'npm-cache')], { cwd: batch, signal, timeout: 90_000 });
      signal.throwIfAborted();
      if (!result.ok) throw new Error('Could not install linked preview dependencies. ' + (result.stderr.trim().slice(-700) || result.error?.message || ''));
      await writeFile(join(batch, '.installed'), '');
    } });
  }

  function boardFor(id: string) {
    let board = boards.get(id);
    if (!board) {
      board = { board: initialBoard, titleLimit: maxTitleLength };
      boards.set(id, board);
    }
    return board;
  }

  function revoke(id: string, permanent: boolean) {
    const board = boards.get(id);
    if (board?.token) {
      tokens.delete(board.token);
      board.token = undefined;
    }
    if (permanent) boards.delete(id);
    for (const key of published) if (key.startsWith(id + '/')) published.delete(key);
  }

  function applyBoardCommand(record: BoardRecord<Board>, command: unknown, titleLimit = record.titleLimit): Board {
    if (!command || typeof command !== 'object' || Array.isArray(command)) throw new InvalidBoardCommand('Invalid task command.');
    const typed = command as { type?: unknown };
    if (typed.type === 'add' && record.board.tasks.length >= 100) throw new InvalidBoardCommand('The Board is full.', 409);
    try { record.board = reduceBoard({ board: record.board, command: typed, newId: randomUUID(), titleLimit }); }
    catch (error) {
      if (!(error instanceof RangeError)) throw error;
      throw new InvalidBoardCommand(error.message);
    }
    return record.board;
  }

  function board(id: string, command?: unknown): Board {
    const record = boardFor(id);
    return command === undefined ? record.board : applyBoardCommand(record, command);
  }

  async function handleBoard(record: BoardRecord<Board>, request: IncomingMessage, response: ServerResponse, allowedOrigin: string,
    { allowSandbox = false, titleLimit = record.titleLimit, token }: { allowSandbox?: boolean; titleLimit?: number; token?: string } = {}) {
    const origin = request.headers.origin;
    if (origin && origin !== allowedOrigin && !(allowSandbox && origin === 'null')) { response.writeHead(403).end(); return; }
    if (origin) response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('Vary', 'Origin');
    if (request.method === 'OPTIONS') {
      response.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type' }).end();
      return;
    }
    if (request.method === 'POST') {
      if (request.headers['content-type'] !== 'application/json') { response.writeHead(415).end(); return; }
      const chunks: Buffer[] = [];
      let bytes = 0;
      try {
        for await (const part of request.iterator({ destroyOnReturn: false })) {
          bytes += part.length;
          if (bytes > 8192) {
            request.resume();
            response.writeHead(413).end();
            return;
          }
          chunks.push(part);
        }
        if (token && token !== record.token) { response.writeHead(404).end(); return; }
        applyBoardCommand(record, JSON.parse(Buffer.concat(chunks).toString('utf8')), titleLimit);
      } catch (error) {
        if (!(error instanceof InvalidBoardCommand || error instanceof SyntaxError)) throw error;
        response.writeHead(error instanceof InvalidBoardCommand ? error.status : 400).end('{"error":"Invalid task command"}');
        return;
      }
    } else if (request.method !== 'GET') { response.writeHead(405).end(); return; }
    response.end(JSON.stringify(record.board));
  }

  async function listen(exact = listeners) {
    let staticOrigin: string | undefined;
    const api = await portPlan.bind('Board API', async (port) => {
      const server = createServer((req, res) => {
        const token = /^\/([\da-f-]{36})\/board$/.exec(req.url ?? '')?.[1];
        const record = token && tokens.get(token);
        if (!record || !staticOrigin) { res.writeHead(404).end(); return; }
        void handleBoard(record, req, res, staticOrigin, { allowSandbox: true, token }).catch(() => { if (!res.writableEnded) res.writeHead(500).end(); });
      });
      server.requestTimeout = 10_000;
      await listenTcp(server, port, apiHost);
      return server;
    }, exact?.apiPort);
    const apiOrigin = loopbackOrigin(apiHost, api.port);
    const closeApi = () => new Promise<void>((resolve) => {
      api.value.close(() => { api.release(); resolve(); });
      api.value.closeAllConnections();
    });
    try {
      const assets = await portPlan.bind('linked web', (port) => {
        const origin = loopbackOrigin(staticHost, port);
        return serveStatic({
          root: dataDir, configFile: false, publicDir: false, appType: 'mpa', build: { outDir: cache.directory },
          plugins: [{ name: 'jenzi-linked-exports', configurePreviewServer(server) {
            server.middlewares.use((req, res, next) => {
              let segments: string[] = [];
              try { segments = decodeURIComponent((req.url ?? '').split('?')[0]).split('/'); } catch { /* Not an export path. */ }
              const [, id, hash, ...asset] = segments;
              if (!segments[0] && asset.length && published.has(id + '/' + hash) &&
                !asset.some(part => part === '.' || part === '..' || part === linkedBindingFile || /[\\\u0000]/.test(part))) next();
              else res.writeHead(404).end();
            });
          } }],
          preview: { host: staticHost, port, strictPort: true, cors: false, headers: {
            // Let React submit handlers run. form-action still prevents a network form submission.
            'Content-Security-Policy': "default-src 'none'; sandbox allow-scripts allow-forms; frame-ancestors " + shellOrigin
              + "; script-src 'unsafe-inline' " + origin + "; style-src 'unsafe-inline' " + origin
              + "; connect-src " + apiOrigin + "; img-src data: " + origin + "; font-src data: " + origin
              + "; base-uri 'none'; form-action 'none'",
            'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
          } },
        });
      }, exact?.staticPort);
      staticOrigin = loopbackOrigin(staticHost, assets.port);
      return { staticOrigin, apiOrigin, listeners: { staticHost, apiHost, staticPort: assets.port, apiPort: api.port }, async close() {
        await Promise.allSettled([closeApi(), assets.value.close().finally(assets.release)]);
      } };
    } catch (error) {
      await closeApi();
      throw error;
    }
  }

  function endpointsMatch(a: LinkedPreviewListeners, b: LinkedPreviewListeners) {
    return a.staticHost === b.staticHost && a.apiHost === b.apiHost && a.staticPort === b.staticPort && a.apiPort === b.apiPort;
  }

  function allowedEndpoints(value: LinkedPreviewListeners | undefined): value is LinkedPreviewListeners {
    return Boolean(value && value.staticHost === staticHost && value.apiHost === apiHost &&
      portPlan.allowsExact?.(value.staticPort) && portPlan.allowsExact?.(value.apiPort) &&
      (staticHost !== apiHost || value.staticPort !== value.apiPort) && (!listeners || endpointsMatch(value, listeners)));
  }

  async function reconcile(isLinkedApp: (id: string) => Promise<boolean>) {
    const outcomes = new Map<string, Restored>();
    const ready: [string, ActiveLinkedExport][] = [];
    const tokenCounts = new Map<string, number>();
    // An unreadable index cannot prove any identity. Do not prevent the shell itself from opening.
    const rows = await cache.activeLinked().catch(() => []);
    for (const [id, record] of rows) {
      if (!host.isAppId(id)) continue;
      // Never trust a persisted port, key, app ID or token as proof of ownership.
      if (!record || typeof record.revision !== 'string' || !/^[a-f0-9]{64}$/.test(record.revision) ||
        typeof record.token !== 'string' || !host.isAppId(record.token) ||
        !Number.isInteger(record.titleLimit) || record.titleLimit < 1 || record.titleLimit > 1000 ||
        !allowedEndpoints(record.listeners) || !await isLinkedApp(id) ||
        typeof record.key !== 'string' || !await cache.completeLinkedExport(id, record.key, linkedBinding(record))) {
        outcomes.set(id, { error: unavailable });
        continue;
      }
      ready.push([id, record]);
      tokenCounts.set(record.token, (tokenCounts.get(record.token) ?? 0) + 1);
    }
    const eligible = ready.filter(([id, record]) => {
      if (tokenCounts.get(record.token) === 1) return true;
      outcomes.set(id, { error: unavailable });
      return false;
    });
    const requested = eligible[0]?.[1].listeners;
    if (!requested) return outcomes;
    if (!eligible.every(([, record]) => endpointsMatch(record.listeners, requested))) {
      // A shared pair cannot be rebound to contradictory endpoints. Do not guess which record wins.
      for (const [id] of eligible) outcomes.set(id, { error: unavailable });
      return outcomes;
    }
    restoredEndpoints = requested;
    try {
      const { staticOrigin, apiOrigin } = await (pair = listen(requested));
      for (const [id, record] of eligible) {
        const board = boardFor(id);
        board.token = record.token;
        board.titleLimit = record.titleLimit;
        tokens.set(record.token, board);
        published.add(record.key);
        outcomes.set(id, { record, artifact: { key: record.key, revision: record.revision,
          expoUrl: staticOrigin + '/' + record.key + '/index.html', webUrl: staticOrigin + '/' + record.key + '/web.html',
          nativeCommand: 'EXPO_PUBLIC_BOARD_API=' + apiOrigin + '/' + record.token + ' npm run ios' } });
      }
    } catch {
      pair = undefined;
      for (const [id] of eligible) outcomes.set(id, { error: conflict });
    }
    return outcomes;
  }

  async function pinnedFiles(files: Files) {
    const required = await Promise.all(pinned.map(async (path) => files[path] === await readFile(join(template, path), 'utf8')));
    if (required.includes(false)) throw new Error('This linked preview uses the pinned starter manifest, lockfile and entry points. Restore those files before building.');
    const modules = await installedModules();
    if (!modules) throw new ExpoSetupRequired();
    return modules;
  }

  async function phone(id: string, files: Files) {
    const modules = await pinnedFiles(files);
    // The QR serves a source snapshot, even if the desktop has not published that revision.
    const titleLimit = await previewTitleLimit(files);
    const record = boardFor(id);
    return { modules, metroConfig: metro,
      files: Object.fromEntries(Object.entries(files).filter(([path]) =>
        isLinkedScaffold(path) || /^apps\/mobile\/src\/|^packages\/core\//.test(path))),
      board: (req: IncomingMessage, res: ServerResponse, origin: string) => handleBoard(record, req, res, origin, { titleLimit }),
    };
  }

  async function render(id: string, files: Files, signal: AbortSignal) {
    const modules = await pinnedFiles(files);
    if (Object.entries(files).some(([path, source]) => path.endsWith('.css') && /(?:@import|url\s*\()/i.test(source))) {
      throw new Error('Web build failed: linked stylesheet imports and file URLs are not supported.');
    }
    const expoBin = join(modules, expoCli);
    const { staticOrigin, apiOrigin, listeners: endpoints } = await (pair ??= listen(restoredEndpoints ?? listeners).catch((error: unknown) => {
      pair = undefined;
      throw restoredEndpoints ? new Error(conflict) : error;
    }));
    const board = boardFor(id);
    const titleLimit = await previewTitleLimit(files);
    const token = board.token ??= randomUUID();
    tokens.set(token, board);
    const api = apiOrigin + '/' + token;
    const hash = createHash('sha256').update(JSON.stringify([token, metro, 'preview-storage-v1', Object.entries(files).sort()])).digest('hex').slice(0, 24);
    const key = id + '/' + hash;
    const linked = { key, listeners: endpoints, token, titleLimit };
    const expoUrl = staticOrigin + '/' + key + '/index.html';
    const webUrl = staticOrigin + '/' + key + '/web.html';
    function withBoardRule(reservation: NonNullable<Awaited<ReturnType<Cache['reserve']>>>) {
      return { ...reservation, url: expoUrl, webUrl, api, linked,
        async activate(revision: Parameters<typeof reservation.activate>[0]) {
        const active = await reservation.activate(revision);
        if (active) {
          board.titleLimit = titleLimit;
          published.add(key);
        }
        return active;
      } };
    }
    const cached = await cache.reserve(key, signal);
    if (cached) return withBoardRule(cached);
    const dir = join(dataDir, 'linked-builds');
    await mkdir(dir, { recursive: true });
    // Rollup resolves HTML entry paths through symlinks. Give all builders the same canonical root.
    const stage = await realpath(await mkdtemp(join(dir, 'candidate-')));
    try {
      const config = JSON.parse(files['apps/mobile/app.json']);
      config.expo.experiments = { baseUrl: '/' + key };
      await symlink(modules, join(stage, 'node_modules'), 'dir');
      const staged = { ...files, 'apps/mobile/app.json': JSON.stringify(config), 'apps/mobile/metro.config.cjs': metro };
      await Promise.all(Object.entries(staged).map(async ([path, content]) => {
        const dest = join(stage, path);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, content);
      }));
      async function compile(target: string, args: string[], cwd: string) {
        const result = await execFileBuffered(process.execPath, args, { cwd, signal, timeout: 65_000, env: {
          PATH: process.env.PATH, TMPDIR: stage,
          ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
          CI: '1', EXPO_OFFLINE: '1', EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1', EXPO_PUBLIC_BOARD_API: api,
        } });
        signal.throwIfAborted();
        if (!result.ok) {
          const log = result.stderr.replace(/\x1b\[[0-9;]*m/g, '').replaceAll(stage + '/', '');
          const line = log.split('\n').find((item) => /SyntaxError|Could not resolve|Unsupported|Unable to resolve|TransformError/.test(item));
          throw new Error(target + ' build failed. ' + (line?.trim() || log.trim().slice(0, 700) || result.error?.message || 'No diagnostic.'));
        }
      }
      const phone = join(stage, 'phone-dist');
      const web = join(stage, 'web-dist');
      const results = await Promise.allSettled([
        compile('Web', [webBuilder, stage, web, '/' + key + '/', api, previewErrorScript], stage),
        compile('Expo', [expoBin, 'export', '--platform', 'web', '--output-dir', phone, '--max-workers', '2'], join(stage, 'apps/mobile')),
      ]);
      for (const result of results) if (result.status === 'rejected') throw result.reason;
      await Promise.all([
        readFile(join(web, 'index.html'), 'utf8').then(html => writeFile(join(phone, 'web.html'), enableStaticPreviewStorage(html))),
        readFile(join(phone, 'index.html'), 'utf8').then(html => writeFile(join(phone, 'index.html'), enableStaticPreviewStorage(html))),
        // Bind the saved row to the actual export before publishing it. An invalid row must
        // never participate in cross-app endpoint or token checks. No bearer is stored here.
        writeFile(join(phone, linkedBindingFile), linkedBinding(linked), { mode: 0o600 }),
      ]);
      await rename(join(web, 'web-assets'), join(phone, 'web-assets'));
      const bytes = await exportBytes(phone);
      if (bytes > maxExportCacheBytes || !await exists(join(phone, 'index.html'))) throw new Error('Expo output is missing or exceeds the preview budget.');
      const reservation = await cache.reserve(key, signal, { path: phone, bytes });
      if (!reservation) throw new Error('No paired preview was reserved.');
      return withBoardRule(reservation);
    } finally { await rm(stage, { recursive: true, force: true }); }
  }

  return { render, reconcile, phone, board, revoke, installApproved, installed: async () => Boolean(await installedModules()), async close() {
    shutdown.abort();
    if (pair) await pair.then((listeners) => listeners.close(), () => {});
  } };
}
