import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileBuffered } from '@jini-ai/platform/shell';
import { transform } from 'esbuild';
import { parseAst } from 'vite';
import { starterRequiredExit } from './linked-web-imports.mjs';
import type { ActiveLinkedExport, LinkedPreviewListeners, PreviewArtifact } from '../contract.ts';
import type { ExpoHost, PreviewPortPlan } from './expo-host.ts';
import { coreImportError, corePlatformImport } from './core-boundary.ts';
import { dependenciesInstalled, exists, expoInstallEnv, expoRegistry, ExpoSetupRequired, exportBytes, linkedBindingFile, maxExportCacheBytes, waitForExpoLock, type createExpoCache } from './expo-cache.ts';
type Files = Record<string, string>;

const webBuilder = fileURLToPath(new URL('./linked-web-build.mjs', import.meta.url));
type Loopback = '127.0.0.1' | '::1';
export type { LinkedPreviewListeners } from '../contract.ts';
const loopbackOrigin = (host: Loopback, port: number) => `http://${host === '::1' ? '[::1]' : host}:${port}`;
const unavailable = 'Linked preview unavailable. Its saved export could not be verified.';
const conflict = 'Linked preview port conflict. Close the other listener and restart Jenzi.';
type Restored = { artifact: PreviewArtifact; record: ActiveLinkedExport } | { error: string };
// A saved export holds only the web face. Rows bound to an older layout no longer verify.
const exportLayout = 'web-only-v1';
function linkedBinding({ key, listeners, token, titleLimit }: Omit<ActiveLinkedExport, 'revision'>) {
  const { staticHost, staticPort, apiHost, apiPort } = listeners;
  return createHash('sha256').update(JSON.stringify([exportLayout, key, staticHost, staticPort, apiHost, apiPort, token, titleLimit])).digest('hex');
}
const sourceFile = String.raw`(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:[cm]?[jt]s|[jt]sx|css|json|svg)$`;
export type LinkedLayout = {
  name: 'faces' | 'legacy'; core: string; web: string; mobile: string; pinned: readonly string[]; source: RegExp;
  /** Pinned files that no longer exist in the template are checked by digest. */
  pinnedDigests?: Readonly<Record<string, string>>;
  /** Earlier versions of the template's pinned files, still accepted by digest so apps made with them keep building. */
  earlierDigests?: Readonly<Record<string, readonly string[]>>;
};
// Spec web-mobile-both, slice 2: a new Both app is one shared core/ plus a web/ and a mobile/ face.
const faces: LinkedLayout = {
  name: 'faces', core: 'core', web: 'web', mobile: 'mobile',
  pinned: ['package.json', 'package-lock.json', 'tsconfig.json', 'oxlint.json', 'web/index.html', 'web/tsconfig.json',
    'mobile/index.js', 'mobile/app.json', 'mobile/package.json', 'mobile/metro.config.cjs', 'mobile/tsconfig.json'],
  source: new RegExp(String.raw`^(?:(?:web|mobile)\/src\/|core\/)` + sourceFile),
  // Owner 12-10: 7fc3d8f (before @expo/ui and expo/types) and c4cc14e (without lucide-react).
  earlierDigests: {
    'package.json': [
      'd571a8d6c6f37650617c9838687b4f4b2705191e2bd72bd005d9b8cb2de9a055',
      'ad3149b6799265941bd1703f24570e3c7a12c67f901a8332f2392b9cb58adcf2',
      '467c5e35bce88fdb5bdde5ba52d87932d7229b36369649d36583927341e028e1', // e467e8f, before Jini UI 0.7.20
      '578e7e0c78dee3ca195b8c17b3ddab517ce2936509c46086719ecaffb5cdb76d', // 5b13100, before Jini UI 0.7.21
      'e1a6d12592ea63eeaf603698e330f42d9c56a2d80c4ee099c37de538f827897e', // 2966482, before starter code checks
    ],
    'package-lock.json': [
      '89a4ed5a8b1a494122e629a726c9ef56c2a0b8b702aa7629ce92d3ad7e92bd73',
      '8552dcd86e76d37fcc7f6f9bfac5f76940198f5d010f016c1d0c84d9a867beae',
      '1e2918c3ed9ed42e1f98885436ea81acf3cecd383ebbfab7e304711c8eec0bde', // 1bf12ba, before Jini 0.7.16
      '911f2deaf09fb877ba1b84eccc0ae0f13bd3f2cd60d91f00557e8055f725a116', // e467e8f, before Jini UI 0.7.20
      'c8d28695912b2fd811f7571ab24308dbccb106aecadad5752b0abef3e76974f0', // 5b13100, before Jini UI 0.7.21
      '44d792e65f0ed8b010cf13bafbf7ebcad5818dd3e425529f683f5937735fca7d', // 2966482, before starter code checks
    ],
    'mobile/tsconfig.json': ['ebb8bb87d59e749d6d48a41715332d93d85ac35fefd9554f8d051a8bd23b9d90'],
  },
};
// Both apps made before slice 2 keep the packages/core layout. Moving them needs the owner's OK (spec, "Not in this work").
const legacyDigests = {
  'package.json': '934b9f17d6819ce10fb86ccee355efb972a0db1889ad78cbf20954b4d98e1436',
  'package-lock.json': '89a4ed5a8b1a494122e629a726c9ef56c2a0b8b702aa7629ce92d3ad7e92bd73',
  'tsconfig.json': 'a3f63594e0d26e0dfe5694c8591348c6b1155eae8dd210518d8a431154d78ba8',
  'apps/web/index.html': 'd2ffd81d5a2f04d26f5e4afdf6f56fb1e88cdc7be441502a1ba24c6492c2353d',
  'apps/mobile/index.js': 'd93097ac7890ef596c5cb3971a3c531874a53eb8ab90288765b9032430ce941f',
  'apps/mobile/app.json': '43b61a0853fa2a9a8eec642893f7487da322769ea1e1dcf36c78fe2c6a2c54f9',
  'apps/mobile/package.json': 'b402880c79e5fc0e238723d6a8ae6fdb146dcc5df4a19f436363616db10a283f',
  'apps/mobile/metro.config.cjs': 'd9fae1a56a3d8e2a7ebf9b45f6ac660d1821b681efc24819d4417c7485b91c55',
} as const;
const legacy: LinkedLayout = {
  name: 'legacy', core: 'packages/core', web: 'apps/web', mobile: 'apps/mobile',
  pinned: Object.keys(legacyDigests), pinnedDigests: legacyDigests,
  source: new RegExp(String.raw`^(?:apps\/(?:web|mobile)\/src\/|packages\/core\/)` + sourceFile),
};
export const linkedLayouts = { faces, legacy } as const;

/** The layout an app's files use. Only apps made before slice 2 have packages/core or apps/. */
export function linkedLayout(files: Files): LinkedLayout {
  return Object.keys(files).some((path) => path.startsWith('packages/core/') || path.startsWith('apps/')) ? legacy : faces;
}
/** An editable source path, in the given layout or in either one. */
export function isLinkedSourcePath(path: string, layout?: LinkedLayout) {
  return (layout ? [layout] : [faces, legacy]).some(({ source, mobile, web }) =>
    source.test(path) || path === mobile + '/app.json' || path === mobile + '/eas.json' || path === web + '/index.html');
}
/**
 * The scaffold files a linked preview still requires to match the starter: the package manifests and lockfile, since
 * they describe the locked starter independently of any packages added to this app's deps/. The other
 * scaffold files (entry points, app.json, index.html, tsconfig, oxlint) are the app's own to change (owner 2026-12-16).
 */
export function linkedLockedFiles({ pinned }: Pick<LinkedLayout, 'pinned'>) {
  return pinned.filter((path) => /(?:^|\/)package(?:-lock)?\.json$/.test(path));
}
export function isLinkedScaffold(path: string) { return faces.pinned.includes(path) || legacy.pinned.includes(path); }

/** The starter's runtime dependencies, from its package.json. */
async function starterDependencies(dir: string) {
  return Object.keys(JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')).dependencies ?? {});
}
/** A template checkout serves previews only when every starter dependency is installed in it. */
export async function templateModulesReady(template: string) {
  const modules = join(template, 'node_modules');
  return await exists(join(modules, 'expo/bin/cli')) && dependenciesInstalled(modules, await starterDependencies(template));
}

export async function linkedStarterFiles(template: string): Promise<Files> {
  // The app's source keys always use slash separators, including when read on Windows.
  async function walk(sourceDir: string): Promise<string[]> {
    const entries = await readdir(join(template, sourceDir), { withFileTypes: true });
    return (await Promise.all(entries.map(entry => {
      const source = sourceDir + '/' + entry.name;
      return entry.isDirectory() ? walk(source) : [source];
    }))).flat().filter(path => isLinkedSourcePath(path, faces));
  }
  const sources = (await Promise.all([faces.web + '/src', faces.mobile + '/src', faces.core].map(walk))).flat();
  return Object.fromEntries(await Promise.all([...faces.pinned, 'jenzi.json', ...sources].map(async (path) => [path, await readFile(join(template, path), 'utf8')])));
}

const linkedAssetRoot = /^(?:(?:apps\/)?(?:web|mobile)\/)?assets(?=\/)/;

function linkedPackageStylesheet(kind: string, path: string) {
  // Bare package imports resolve through node_modules. Parent segments are local paths.
  return kind.startsWith('@') && !/url\(/i.test(kind) && !path.startsWith('.') && !path.split('/').includes('..');
}

function linkedCssTarget(files: Readonly<Record<string, string>>, source: string, kind: string, target: string) {
  let path: string;
  try { path = decodeURIComponent(target.split(/[?#]/)[0]!); }
  catch { return false; }
  if (/[\\\u0000]/.test(path) || /^[a-z][\w+.-]*:/i.test(path)) return false;
  if (path.startsWith('/')) {
    // Vite stages saved assets under the export's public root.
    const asset = path.slice(1);
    return linkedAssetRoot.test(asset) && posix.normalize(asset) === asset && Object.hasOwn(files, asset);
  }
  const local = posix.normalize(posix.join(posix.dirname(source), path));
  if (/^\.\.(?:\/|$)/.test(local)) return false;
  return Object.hasOwn(files, local) || linkedPackageStylesheet(kind, path);
}

/** The first local stylesheet reference that cannot be resolved inside the app. */
export function linkedCssEscape(files: Readonly<Record<string, string>>): string | undefined {
  const reference = /(@import\s+(?:url\(\s*)?|url\(\s*)(?:"([^"]*)"|'([^']*)'|([^)'"\s;]*))/gi;
  for (const [path, source] of Object.entries(files)) {
    if (!path.endsWith('.css')) continue;
    // Keep quoted URL contents intact while skipping disabled stylesheet rules.
    const css = source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\//g,
      part => part.startsWith('/*') ? ' ' : part);
    for (const [, kind, double, single, bare] of css.matchAll(reference)) {
      const target = (double ?? single ?? bare ?? '').trim();
      if (!target || /^(?:https?:|data:|#)/i.test(target)) continue;
      if (!linkedCssTarget(files, path, kind!, target)) return target;
    }
  }
}

/**
 * The web builder's command line. The core/ ban goes as JSON: its message holds a NUL placeholder for the import
 * name, and Node refuses NUL bytes in child-process arguments.
 */
export function linkedWebBuildArgs({ stage, outDir, base, api, previewErrorScript, web, core, extraImports }: {
  stage: string; outDir: string; base: string; api: string; previewErrorScript: string; web: string; core: string; extraImports: string;
}) {
  const coreBan = JSON.stringify({ pattern: corePlatformImport.source, message: coreImportError('\0') });
  return [webBuilder, stage, outDir, base, api, previewErrorScript, web, core, coreBan, extraImports];
}

/** The phone face's Metro config: Expo's defaults plus the core/ platform import ban. The starter ships it as mobile/metro.config.cjs. */
export function linkedMetroConfig({ core, mobile }: Pick<LinkedLayout, 'core' | 'mobile'>) {
  const [before, after] = coreImportError('\0').split('\0');
  return `const { getDefaultConfig } = require('expo/metro-config');
const { resolve, sep } = require('node:path');
const { realpathSync } = require('node:fs');

const root = resolve(__dirname, '${mobile.split('/').map(() => '..').join('/')}');
const core = resolve(root, '${core}');
const modules = realpathSync(resolve(root, 'node_modules'));
// The shared core is also built for the web, so it may not import react-dom, React Native or Expo.
const platformImport = ${corePlatformImport};
const config = getDefaultConfig(__dirname);
config.watchFolders = [core, modules];
config.resolver.nodeModulesPaths = [modules];
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (context.originModulePath.startsWith(core + sep) && platformImport.test(name)) {
    throw new Error(${JSON.stringify(before)} + name + ${JSON.stringify(after)});
  }
  return (upstream ?? context.resolveRequest)(context, name, platform);
};
module.exports = config;
`;
}

type Cache = ReturnType<typeof createExpoCache>;
export class InvalidBoardCommand extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

type BoardRecord<Board> = { token?: string; board: Board; titleLimit: number };

/** Read the starter's declared rule as data, without evaluating agent-editable source in Jenzi. */
async function previewTitleLimit(files: Files, fallback: number): Promise<number> {
  const logic = linkedLayout(files).core + '/logic.ts';
  const fail = () => new Error(`The linked board needs maxTitleLength exported as an integer literal from 1 to 1000 in ${logic}.`);
  const source = files[logic];
  if (!source || !source.includes('maxTitleLength')) return fallback;
  const { code } = await transform(source, { loader: 'ts', format: 'esm' });
  const { body } = parseAst(code);
  const exported = body.some((node) => node.type === 'ExportNamedDeclaration' && !node.source &&
    node.specifiers.some(({ local, exported }) => local.type === 'Identifier' && local.name === 'maxTitleLength' &&
      exported.type === 'Identifier' && exported.name === 'maxTitleLength'));
  if (!exported) return fallback;
  for (const node of body) {
    if (node.type !== 'VariableDeclaration' || node.kind !== 'const') continue;
    for (const { id, init } of node.declarations) {
      if (id.type !== 'Identifier' || id.name !== 'maxTitleLength' || init?.type !== 'Literal' || typeof init.value !== 'number') continue;
      if (Number.isSafeInteger(init.value) && init.value >= 1 && init.value <= 1000) return init.value;
    }
  }
  throw fail();
}

export function createLinkedPreview<Board extends { tasks: readonly unknown[] }>({ dataDir, shellOrigin, cache, portPlan, listeners, expoVersion, host, sharedSdk }: {
  dataDir: string; shellOrigin: string; cache: Cache; portPlan: PreviewPortPlan;
  listeners?: LinkedPreviewListeners; expoVersion: string; host: ExpoHost<Board>;
  sharedSdk: { installed: () => Promise<boolean>; installApproved: (signal: AbortSignal) => Promise<void> };
}) {
  const { linkedTemplate: template, linkedBoard, listenTcp, serveStatic, enableStaticPreviewStorage, previewErrorScript, reporter } = host;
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
    if (await templateModulesReady(template)) return templateModules;
    const modules = join(batch, 'node_modules');
    if (await exists(join(batch, '.installed')) && await exists(join(modules, expoCli))
      && await dependenciesInstalled(modules, await starterDependencies(template))) return modules;
  }

  async function installApproved(requestSignal: AbortSignal) {
    const signal = AbortSignal.any([requestSignal, shutdown.signal]);
    await waitForExpoLock({ lockPath: batch + '.lock', signal, timeoutMs: Infinity, async run() {
      if (await installedModules()) return;
      signal.throwIfAborted();
      await mkdir(batch, { recursive: true });
      // An older batch (before @expo/ui) stays unusable until this install finishes.
      await rm(join(batch, '.installed'), { force: true });
      await Promise.all(['package.json', 'package-lock.json'].map(async (path) =>
        writeFile(join(batch, path), await readFile(join(template, path)))));
      const result = await execFileBuffered('npm', ['ci', '--registry', expoRegistry, '--ignore-scripts', '--no-audit', '--no-fund',
        '--cache', join(dataDir, 'expo', 'npm-cache')], { cwd: batch, env: expoInstallEnv(batch), signal, timeout: 90_000 });
      signal.throwIfAborted();
      if (!result.ok) throw new Error('Could not install linked preview dependencies. ' + (result.stderr.trim().slice(-700) || result.error?.message || ''));
      await writeFile(join(batch, '.installed'), '');
    } });
    // The starter's frozen lock cannot supply every package in Expo Go. Reuse the mobile SDK
    // after releasing the starter lock, so the two installs never write into the same tree.
    await sharedSdk.installApproved(signal);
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
    const api = await portPlan.bind('Board API', { async start(port) {
      const server = createServer((req, res) => {
        const token = /^\/([\da-f-]{36})\/board$/.exec(req.url ?? '')?.[1];
        const record = token && tokens.get(token);
        if (!record || !staticOrigin) { res.writeHead(404).end(); return; }
        void handleBoard(record, req, res, staticOrigin, { allowSandbox: true, token }).catch(() => { if (!res.writableEnded) res.writeHead(500).end(); });
      });
      server.requestTimeout = 10_000;
      await listenTcp(server, port, apiHost);
      return server;
    }, stop: server => new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    }) }, exact?.apiPort);
    const apiOrigin = loopbackOrigin(apiHost, api.port);
    try {
      const assets = await portPlan.bind('linked web', { start(port) {
        const origin = loopbackOrigin(staticHost, port);
        return serveStatic({
          root: dataDir, configFile: false, publicDir: false, appType: 'mpa', build: { outDir: cache.directory },
          plugins: [{ name: 'jenzi-linked-exports', configurePreviewServer(server) {
            server.middlewares.use((req, res, next) => {
              let segments: string[] = [];
              try { segments = decodeURIComponent((req.url ?? '').split('?')[0]).split('/'); } catch { /* Not an export path. */ }
              const [, id, hash, ...asset] = segments;
              if (segments[0] || !id || !asset.length || !published.has(id + '/' + hash) ||
                asset.some(part => part === '.' || part === '..' || part === linkedBindingFile || /[\\\u0000]/.test(part))) {
                res.writeHead(404).end();
                return;
              }
              // Vite serves all apps from this listener. Only this published
              // export may use its own currently managed server alongside Board.
              const room = host.serverOrigin?.(id);
              res.setHeader('Cache-Control', 'no-store');
              res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox allow-scripts allow-forms; frame-ancestors " + shellOrigin
                + "; script-src 'unsafe-inline' " + origin + "; style-src 'unsafe-inline' " + origin
                + "; connect-src " + apiOrigin + (room ? ' ' + room : '') + "; img-src data: " + origin + "; media-src data: blob: " + origin + "; font-src data: " + origin
                + "; base-uri 'none'; form-action 'none'");
              next();
            });
          } }],
          preview: { host: staticHost, port, strictPort: true, cors: false, headers: {
            'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
          } },
        });
      }, stop: server => server.close() }, exact?.staticPort);
      staticOrigin = loopbackOrigin(staticHost, assets.port);
      return { staticOrigin, apiOrigin, listeners: { staticHost, apiHost, staticPort: assets.port, apiPort: api.port }, async close() {
        await Promise.allSettled([api.stop(), assets.stop()]);
      } };
    } catch (error) {
      await api.stop();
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
    const rows = await cache.activeLinked().catch(() => {
      reporter?.record({ error: new Error('The saved preview index could not be read.'), step: 'Read the saved previews', operation: 'jenzi.preview' });
      return [];
    });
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
        outcomes.set(id, { record, artifact: { key: record.key, revision: record.revision, webUrl: staticOrigin + '/' + record.key + '/index.html',
          nativeCommand: 'EXPO_PUBLIC_BOARD_API=' + apiOrigin + '/' + record.token + ' npm run ios' } });
      }
    } catch {
      reporter?.record({ error: new Error('The saved preview addresses could not be opened.'), step: 'Restore the saved previews', operation: 'jenzi.preview' });
      pair = undefined;
      for (const [id] of eligible) outcomes.set(id, { error: conflict });
    }
    return outcomes;
  }

  async function assertPinned(files: Files) {
    const layout = linkedLayout(files);
    const { pinnedDigests, earlierDigests } = layout;
    const required = await Promise.all(linkedLockedFiles(layout).map(async (path) => {
      const file = files[path];
      if (file === undefined) return false;
      const digest = () => createHash('sha256').update(file).digest('hex');
      const expected = pinnedDigests?.[path];
      if (expected) return digest() === expected;
      return file === await readFile(join(template, path), 'utf8') || Boolean(earlierDigests?.[path]?.includes(digest()));
    }));
    if (required.includes(false)) throw new Error('This linked preview builds with the starter\'s packages, so its package.json and package-lock.json must match the starter. Restore those files before building.');
  }

  /** Web builds and captures only need the locked starter, even while Phone needs setup. */
  async function sdkModules() {
    const modules = await installedModules();
    if (!modules) throw new ExpoSetupRequired();
    return modules;
  }

  async function phone(id: string, files: Files) {
    await assertPinned(files);
    const modules = await sdkModules();
    if (!await sharedSdk.installed()) throw new ExpoSetupRequired();
    // The QR serves a source snapshot, even if the desktop has not published that revision.
    const titleLimit = await previewTitleLimit(files, maxTitleLength);
    const record = boardFor(id);
    const layout = linkedLayout(files);
    return { modules, metroConfig: linkedMetroConfig(layout), mobile: layout.mobile,
      files: Object.fromEntries(Object.entries(files).filter(([path]) =>
        layout.pinned.includes(path) || isLinkedSourcePath(path, layout) && !path.startsWith(layout.web + '/'))),
      board: (req: IncomingMessage, res: ServerResponse, origin: string) => handleBoard(record, req, res, origin, { titleLimit }),
    };
  }

  async function render(id: string, files: Files, signal: AbortSignal, deps: { directory: string; pins: Record<string, string>; assetBytes?: Record<string, Uint8Array>; assetRevision?: string }) {
    const layout = linkedLayout(files);
    await assertPinned(files);
    const assetEntries = Object.entries(deps.assetBytes ?? {});
    const escape = linkedCssEscape({ ...Object.fromEntries(assetEntries.map(([path]) => [path, ''])), ...files });
    if (escape) throw new Error(`Web build failed: the stylesheet points at ${escape}, which is outside this app. Use a package, a file of the app or a web URL.`);
    const { staticOrigin, apiOrigin, listeners: endpoints } = await (pair ??= listen(restoredEndpoints ?? listeners).catch((error: unknown) => {
      pair = undefined;
      throw restoredEndpoints ? new Error(conflict) : error;
    }));
    const board = boardFor(id);
    const titleLimit = await previewTitleLimit(files, maxTitleLength);
    const token = board.token ??= randomUUID();
    tokens.set(token, board);
    const api = apiOrigin + '/' + token;
    const webSources = Object.entries(files).filter(([path]) => !path.startsWith(layout.mobile + '/') && !Object.hasOwn(deps.assetBytes ?? {}, path)).sort();
    // A manual refresh must pick up an updated reporter even when the saved app is unchanged.
    const hash = createHash('sha256').update(JSON.stringify([token, exportLayout, 'preview-storage-v1', previewErrorScript, webSources, deps.pins, ...(assetEntries.length ? [deps.assetRevision ?? randomUUID()] : [])])).digest('hex').slice(0, 24);
    const key = id + '/' + hash;
    const linked = { key, listeners: endpoints, token, titleLimit };
    const webUrl = staticOrigin + '/' + key + '/index.html';
    function withBoardRule(reservation: NonNullable<Awaited<ReturnType<Cache['reserve']>>>) {
      return { ...reservation, webUrl, api, linked,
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
    // Rollup resolves HTML entry paths through symlinks. Give the builder a canonical root.
    const stage = await realpath(await mkdtemp(join(dir, 'candidate-')));
    try {
      await symlink(host.linkedWebModules, join(stage, 'node_modules'), 'dir');
      await Promise.all(webSources.map(async ([path, content]) => {
        const dest = join(stage, path);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, content);
      }));
      for (const [path, bytes] of assetEntries) {
        const dest = join(stage, 'public', path);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, bytes, { signal });
      }
      const assetRoots = new Set(assetEntries.map(([path]) => linkedAssetRoot.exec(path)?.[0]));
      for (const root of assetRoots) {
        if (!root) continue;
        const dest = join(stage, root);
        await mkdir(dirname(dest), { recursive: true });
        await symlink(join(stage, 'public', root), dest, 'dir');
      }
      // Overlay only validated direct pins under web/ and core/. Never write into the
      // starter or the shared shell node_modules. Both roots must see the same packages.
      const overlay = new Map(Object.keys(deps.pins).map(name => [name, join(deps.directory, 'node_modules', name)]));
      if (!overlay.has('lucide-react')) {
        const starter = await installedModules();
        if (starter) overlay.set('lucide-react', join(starter, 'lucide-react'));
      }
      for (const [name, path] of overlay) {
        for (const root of [layout.web, layout.core]) {
          const dest = join(stage, root, 'node_modules', name);
          await mkdir(dirname(dest), { recursive: true });
          await symlink(path, dest, 'dir');
        }
      }
      const extraImports = [...overlay.keys()].join(',');
      const web = join(stage, 'web-dist');
      const result = await execFileBuffered(process.execPath, linkedWebBuildArgs({ stage, outDir: web, base: '/' + key + '/', api,
        previewErrorScript, web: layout.web, core: layout.core, extraImports }), {
        cwd: stage, signal, timeout: 65_000, env: {
          PATH: process.env.PATH, TMPDIR: stage, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        } });
      signal.throwIfAborted();
      if (!result.ok) {
        if (result.code === starterRequiredExit) throw new ExpoSetupRequired();
        const log = result.stderr.replace(/\x1b\[[0-9;]*m/g, '').replaceAll(stage + '/', '');
        const line = log.split('\n').find((item) => /SyntaxError|Could not resolve|Unsupported|TransformError|cannot import/.test(item));
        throw new Error('Web build failed. ' + (line?.trim() || log.trim().slice(0, 700) || result.error?.message || 'No diagnostic.'));
      }
      const page = join(web, 'index.html');
      if (!await exists(page)) throw new Error('The web build produced no page.');
      await Promise.all([
        readFile(page, 'utf8').then(html => writeFile(page, enableStaticPreviewStorage(html))),
        // Bind the saved row to the actual export before publishing it. An invalid row must
        // never participate in cross-app endpoint or token checks. No bearer is stored here.
        writeFile(join(web, linkedBindingFile), linkedBinding(linked), { mode: 0o600 }),
      ]);
      const bytes = await exportBytes(web);
      if (bytes > maxExportCacheBytes) throw new Error('The web build exceeds the preview budget.');
      const reservation = await cache.reserve(key, signal, { path: web, bytes });
      if (!reservation) throw new Error('No web preview was reserved.');
      return withBoardRule(reservation);
    } finally { await rm(stage, { recursive: true, force: true }); }
  }

  return { render, reconcile, phone, board, revoke, installApproved, sdkModules,
    installed: async () => Boolean(await installedModules()) && sharedSdk.installed(), async close() {
    shutdown.abort();
    if (pair) await pair.then((listeners) => listeners.close(), () => {});
  } };
}
