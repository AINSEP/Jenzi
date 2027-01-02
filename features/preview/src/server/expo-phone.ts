import { createHash, randomUUID } from 'node:crypto';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { mkdir, rm, stat, symlink, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import type { PhoneRuntimeUpdate } from '../contract.ts';
import { createPhoneRuntime } from './phone-dev.ts';
import { createPhoneBridge } from './phone-bridge.ts';
import { bridgeMetro } from './phone-bridge-plugin.ts';
import { needsPhoneRestart, phoneMirror, phoneRefreshQueue, recheckPhone } from './phone-sync.ts';
type Files = Record<string, string>;
import type { MetroChild, PhoneBuild } from './expo-phone-lan.ts';
import type { PreviewPhoneRunner } from './expo-host.ts';
import { sdkConfigPlugins, sdkPackages } from './expo-go-modules.ts';
import { linkedMetroConfig } from './linked.ts';
import type { PhoneSdk } from './expo-sdk.ts';
import { openPhoneSession } from './expo-storage.ts';

type LinkedPhone = { files: Files; modules: string; metroConfig: string; mobile: string; board: NonNullable<PhoneBuild['board']> };
type AssetBytes = Record<string, Uint8Array>;
type PhoneSource = { assetBytes?: AssetBytes; revision?: string; app: { name: string }; files: Files; linked?: LinkedPhone;
  layout?: 'src' | 'faces'; appModules?: string;
  /** Packages the app's files need. Those of Expo's catalog are fetched before Metro starts. */
  packages?: readonly string[] };
type Update = (PhoneRuntimeUpdate | { type: 'revision'; revision: string; restartRequired?: true }) & { sessionId: string };
type Listener = (update: Update) => void;

/** A Mobile app on Both's layout (spec web-mobile-both, slice 2b): the phone face in mobile/, shared code in core/. */
const faces = { core: 'core', mobile: 'mobile' };

/** Generated slugs must identify a project across renames, including copies of the linked
 * Fieldnotes template. Keep explicit app settings and change only the staged JSON.
 */
function phoneSettings(source: string, starter: string | undefined, name: string, id: string) {
  const config = JSON.parse(source);
  const settings = config.expo ?? config;
  const defaults = starter ? JSON.parse(starter).expo : { slug: 'jenzi-fieldnotes' };
  if (!settings.name || settings.name === defaults?.name) settings.name = name;
  if (!settings.slug || settings.slug === defaults?.slug) settings.slug = 'jenzi-' + id;
  return JSON.stringify(config);
}

/** Metro searches the importer's ancestors before nodeModulesPaths. Pin only SDK packages, including
 * subpaths, so a nested app dependency and Expo UI cannot load different native runtimes. Retain the
 * existing resolver for shared-core checks and for Metro's ordinary platform and package exports logic.
 */
function phoneResolver(sdkNames: string[], configPlugins: string[], root: string, starterModules?: string) {
  return `
const sdkNames = new Set(${JSON.stringify(sdkNames)});
const configPlugins = new Set(${JSON.stringify(configPlugins)});
const sdkModules = config.resolver.nodeModulesPaths[0];
${starterModules ? `const starterModules = require('node:fs').realpathSync(${JSON.stringify(starterModules)});
config.watchFolders.push(starterModules);
config.resolver.nodeModulesPaths.push(starterModules);` : ''}
const appModulesPath = require('node:path').resolve(__dirname, '${root}app_modules');
if (require('node:fs').existsSync(appModulesPath)) {
  const appModules = require('node:fs').realpathSync(appModulesPath);
  config.watchFolders.push(appModules);
  config.resolver.nodeModulesPaths.unshift(appModules);
}
const resolvePhone = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  const [first, second] = name.split('/', 2);
  const pkg = first.startsWith('@') ? first + '/' + second : first;
  if (configPlugins.has(pkg)) throw new Error(pkg + ' is an Expo config plugin. Declare it in app.json instead of importing it.');
  const lookup = sdkNames.has(pkg) ? { ...context, disableHierarchicalLookup: true,
    nodeModulesPaths: [sdkModules], extraNodeModules: undefined } : context;
  return (resolvePhone ?? context.resolveRequest)(lookup, name, platform);
};
`;
}

/** The package that Metro or Expo's config could not find. Their own resolvers decide; this only reads the answer. */
function unresolvedPackage(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  return /(?:Unable to resolve (?:module )?|Cannot find module |Failed to resolve plugin for module )["'`]?((?:@[\w.-]+\/)?[\w-][\w.-]*)/.exec(message)?.[1];
}

export function createPhonePreview({ dataDir, sdk, expoDependencies, metroConfig, runPhone, expoAppFiles, expoFacesFiles = {}, reporter, metroFetch, onEnded }: {
  dataDir: string; sdk: PhoneSdk; metroConfig: string; runPhone: PreviewPhoneRunner; expoAppFiles: Files;
  expoDependencies?: Readonly<Record<string, string>>;
  /** The faces layout's pinned package.json, mobile/package.json, mobile/app.json and mobile/index.js. */
  expoFacesFiles?: Files;
  metroFetch?: typeof fetch;
  reporter?: Pick<ErrorReporter, 'record'>;
  /** A preview has stopped and let go of its folders. */
  onEnded?: () => void;
}) {
  type Session = { id: string; signal: AbortSignal; controller: AbortController; assistant?: number;
    viewers: number; release?: ReturnType<typeof setTimeout>; pinned: boolean;
    sessionId: string; listeners: Set<Listener>; runtime?: ReturnType<typeof createPhoneRuntime>;
    queue?: ReturnType<typeof phoneRefreshQueue>; downloading?: readonly string[]; dirty?: boolean; restartRequired?: boolean; failed?: boolean;
    link?: { url: string; notice?: string; revision?: string }; ready: Promise<void>; done: Promise<void>; metro?: MetroChild };
  let session: Session | undefined;
  let sequence = 0;
  let closed = false;
  let stops = 0;
  const cacheRoot = (id: string) => join(dataDir, 'expo', 'metro-cache', createHash('sha256').update(id).digest('hex'));
  const removeCache = (id: string) => rm(cacheRoot(id), { recursive: true, force: true });
  /** Raw tail of each app's last Metro output; the tool boundary redacts it. Kept after the session ends. */
  const tails = new Map<string, string>();
  const tailLimit = 16_000;

  // A reload drops the old HTTP stream before the new page can subscribe. Keep only a
  // checked share alive for that handoff. Explicit Stop and shutdown bypass the grace.
  function watch(current: Session, signal: AbortSignal, update?: Listener) {
    clearTimeout(current.release);
    current.viewers++;
    const leave = () => {
      if (update) current.listeners.delete(update);
      if (--current.viewers || current.signal.aborted) return;
      if (!current.link || current.pinned) current.controller.abort();
      else current.release = setTimeout(() => current.controller.abort(), 3500);
    };
    signal.addEventListener('abort', leave, { once: true });
    return () => signal.removeEventListener('abort', leave);
  }

  // A panel joining a share receives the exact checked link and current device snapshot.
  async function follow(current: Session, signal: AbortSignal, send: (url: string, revision: string, notice?: string) => void, update?: Listener) {
    const unwatch = watch(current, signal, update);
    try {
      await Promise.race([current.ready, current.done]);
      if (signal.aborted || current.signal.aborted || !current.link?.revision) return;
      send(current.link.url, current.link.revision, current.link.notice);
      if (update) {
        current.listeners.add(update);
        if (current.runtime) update({ ...current.runtime.snapshot(), sessionId: current.sessionId });
        if (current.restartRequired || current.failed) update({ type: 'revision', sessionId: current.sessionId, revision: current.link.revision, restartRequired: true });
      }
      await current.done;
    } finally {
      if (update) current.listeners.delete(update);
      unwatch();
    }
  }

  async function open({ id, signal: requestSignal, send, prepare, assistant, clearSession, joinShare, onEnd, update, onChecked, onFailure }: {
    id: string; signal: AbortSignal; send: (url: string, notice?: string) => void;
    assistant?: 'start' | 'restart'; clearSession?: string; onEnd?: () => void;
    joinShare?: { session?: number; send: (url: string, revision: string, notice?: string) => void };
    prepare: (signal: AbortSignal, refresh?: boolean) => Promise<PhoneSource>;
    update?: Listener;
    onChecked?: (revision: string, files: Files, assetBytes?: AssetBytes) => void;
    onFailure?: (revision: string | null, error: unknown) => void;
  }) {
    requestSignal.throwIfAborted();
    if (closed) throw new Error('The phone preview is closing.');
    if (clearSession !== undefined && !runtime(id, clearSession)) throw new Error('That phone preview has stopped.');
    // A tool-approved session can be followed even without refresh callbacks.
    // A pinned last-good panel still cannot become the default share.
    if (joinShare && session?.id === id && (session.assistant || (!session.pinned && session.link)) && !session.signal.aborted &&
        (joinShare.session === undefined || session.assistant === joinShare.session)) {
      return follow(session, requestSignal, joinShare.send, update);
    }
    // A delayed request from the panel must never start a new LAN share.
    if (joinShare?.session !== undefined) throw new Error('That phone preview has stopped.');
    // A restart or a replacement for an unfinished startup waits for the old Metro
    // to exit. Another app still waits for an explicit owner stop.
    const priorStops = stops;
    while (session) {
      const current = session;
      if (assistant === 'start' && current.id === id && !current.signal.aborted) {
        return Promise.race([current.ready, current.done]);
      }
      if (current.id === id) current.controller.abort();
      else if (!current.signal.aborted) throw new Error('Close the other phone preview in Jenzi before opening a new one.');
      await current.done.catch(() => {});
      requestSignal.throwIfAborted();
      // Stop or trash can arrive while a replacement waits for Metro to exit.
      if (priorStops !== stops) return;
      // A delayed clear belongs only to the original QR. Never replace a newer share.
      if (clearSession && session) throw new Error('The phone preview changed.');
    }
    requestSignal.throwIfAborted();
    if (closed) throw new Error('The phone preview is closing.');
    let folder: Awaited<ReturnType<typeof openPhoneSession>> | undefined;
    const controller = new AbortController();
    const abort = () => controller.abort();
    const signal = controller.signal;
    const transport = createPhoneBridge(signal);
    let ready!: () => void;
    const active: Session = { id, signal, controller, assistant: assistant && ++sequence,
      viewers: 0, pinned: !onChecked,
      sessionId: randomUUID(), listeners: new Set(),
      ready: new Promise<void>(resolve => { ready = resolve; }), done: Promise.resolve() };
    const unwatch = assistant ? undefined : watch(active, requestSignal, update);
    if (assistant) requestSignal.addEventListener('abort', abort, { once: true });
    const emit = (event: PhoneRuntimeUpdate | { type: 'revision'; revision: string; restartRequired?: true }) => {
      if (signal.aborted || session !== active) return;
      for (const listener of active.listeners) listener({ ...event, sessionId: active.sessionId });
    };
    let refresh: ((origin: string) => Promise<void>) | undefined;
    let attempted: string | null = null;
    session = active;
    tails.set(id, '');
    /** Shows which packages the preview waits for, while it waits. */
    async function fetchPackages(names: readonly string[]) {
      try { await sdk.add(names, signal, missing => { active.downloading = missing; }); }
      finally { active.downloading = undefined; }
    }
    /** A package of Expo's catalog that the failed bundle needed and this copy of the SDK does not have. */
    async function absentPackage(error: unknown) {
      const name = unresolvedPackage(error);
      return name && expoModules ? (await sdk.lacking([name], expoModules))[0] : undefined;
    }
    let expoModules: string | undefined;
    const run = ({ app, files, linked, layout, revision, appModules, assetBytes }: PhoneSource) => runPhone({
      metroFetch,
      signal, clearCache: assistant === 'restart' || Boolean(clearSession),
      onMetro(child) { active.metro = child; },
      onLog(chunk) { tails.set(id, ((tails.get(id) ?? '') + chunk).slice(-tailLimit)); },
      send(url, notice, origin) {
        signal.throwIfAborted();
        active.link = { url, revision, notice };
        send(url, notice);
        if (update) active.listeners.add(update);
        if (origin) {
          active.runtime = createPhoneRuntime({ metroFetch, origin, signal, emit, bridge: transport.bridge, reporter });
          transport.connect(origin);
          if (onChecked && refresh) {
            active.queue = phoneRefreshQueue(signal, () => refresh!(origin), error => {
              active.failed = true;
              if (active.link?.revision) emit({ type: 'revision', revision: active.link.revision, restartRequired: true });
              onFailure?.(attempted, error);
            });
            if (active.dirty) active.queue.request();
          }
        }
        if (assistant) requestSignal.removeEventListener('abort', abort);
        ready();
      },
      async stage({ signal }) {
        folder = await openPhoneSession(join(dataDir, 'expo'));
        const { root, uses } = folder;
        const cacheFor = (modules: string) => join(cacheRoot(id), createHash('sha256').update(modules).digest('hex'));
        const modules = expoModules = await sdk.claim(signal, tree => uses([tree, ...linked ? [linked.modules] : [], cacheFor(tree)]));
        const onFaces = !linked && layout === 'faces';
        const face = linked ? linked.mobile + '/' : onFaces ? faces.mobile + '/' : '';
        const cwd = join(root, face);
        const appPath = face + 'app.json';
        const configPath = face + 'metro.config.cjs';
        const bridge = transport.files(face);
        const scaffold = onFaces ? expoFacesFiles : expoAppFiles;
        // A faces app gets a Both app's Metro config: it watches core/ and keeps core/ off platform imports.
        // Linked apps run Expo and React from the same SDK as Mobile. Keep starter-only packages
        // reachable without letting a starter importer pick a second React from its ancestors.
        const sdkNames = Object.keys(await sdkPackages(modules, expoDependencies));
        const configPlugins = await sdkConfigPlugins(modules, sdkNames);
        const metro = (linked ? linked.metroConfig : onFaces ? linkedMetroConfig(faces) : metroConfig + '\n'
          + "const phoneModules = require('node:fs').realpathSync(resolve(__dirname, 'node_modules'));\n"
          + 'config.watchFolders = [phoneModules]; config.resolver.nodeModulesPaths = [phoneModules];\n')
          + phoneResolver(sdkNames, configPlugins, '../'.repeat(face.split('/').length - 1), linked?.modules)
          + (face ? '\nconfig.watchFolders.push(require("node:path").resolve(__dirname, '
            + JSON.stringify('../'.repeat(face.split('/').length - 1) + 'assets') + '));\n' : '')
          + bridgeMetro;
        // Preserve the app's settings, entry and assets on every revision, omitting Markdown documentation.
        function stageFiles(input: PhoneSource): Files {
          const projectFiles = input.linked ? input.linked.files : {
            ...scaffold, ...Object.fromEntries(Object.entries(input.files).filter(([path]) =>
              !/\.md$/i.test(path) || path.startsWith(face + 'assets/'))),
          };
          const settings = phoneSettings(projectFiles[appPath]!, linked ? undefined : scaffold[appPath], input.app.name, id);
          if (!projectFiles[face + 'src/App.tsx'] && !Object.keys(projectFiles).some(path => path.startsWith(face + 'app/'))) {
            throw new Error('Build an Expo app in this workspace before opening the phone preview.');
          }
          for (const path of Object.keys(projectFiles)) {
            if (!path.toLowerCase().startsWith(face)) continue;
            if (/^(?:jenzi-phone-(?:dev|entry)\.|modules(?:$|\/jenzi-phone(?:$|\/)))/i.test(path.slice(face.length))) {
              throw new Error('A file conflicts with the phone preview runtime: ' + path);
            }
          }
          return { ...projectFiles, ...bridge, [appPath]: settings, [configPath]: metro };
        }
        let staged = stageFiles({ app, files, linked });
        let stagedAssets = assetBytes;
        if (face) await mkdir(join(root, 'assets'), { recursive: true });
        // A pre-ports Web app may have no shared files yet. Metro requires every watch folder to exist.
        if (onFaces) await mkdir(join(root, faces.core), { recursive: true });
        await symlink(modules, join(root, 'node_modules'), 'dir');
        if (appModules && await stat(appModules).then(entry => entry.isDirectory(), () => false)) {
          await symlink(appModules, join(root, 'app_modules'), 'dir');
        }
        const mirror = phoneMirror(root);
        await mirror({ ...staged, ...stagedAssets }, signal);
        let board = linked?.board;
        refresh = async origin => {
          if (active.restartRequired || !active.link) return;
          attempted = null;
          const input = await prepare(signal, true);
          signal.throwIfAborted();
          if (!input.revision || active.restartRequired || (!active.failed && input.revision === active.link.revision)) return;
          attempted = input.revision;
          const next = stageFiles(input);
          // Metro keeps the copy of the SDK it opened with. New packages are in a newer one, which a restart uses.
          if ((await sdk.lacking(input.packages ?? [], modules)).length) {
            await fetchPackages(input.packages ?? []);
            requireRestart(active);
            return;
          }
          if (input.layout !== layout || input.linked?.mobile !== linked?.mobile || needsPhoneRestart(staged, next, face)) {
            requireRestart(active);
            return;
          }
          try {
            await mirror({ ...next, ...input.assetBytes }, signal);
            await recheckPhone(origin, signal, metroFetch);
            signal.throwIfAborted();
          } catch (error) {
            // A failed edit must not replace the checked snapshot or the Board bound to this QR.
            if (!signal.aborted) await mirror({ ...staged, ...stagedAssets }, signal).catch(() => requireRestart(active));
            const missing = signal.aborted ? undefined : await absentPackage(error);
            if (!missing) throw error;
            await fetchPackages([missing]);
            requireRestart(active);
            return;
          }
          if (active.restartRequired) return;
          staged = next;
          stagedAssets = input.assetBytes;
          active.failed = false;
          board = input.linked?.board;
          active.link.revision = input.revision;
          onChecked?.(input.revision, input.files, input.assetBytes);
          emit({ type: 'revision', revision: input.revision });
        };
        // Sessions are disposable. Keep only Metro transforms, scoped to this profile, app and SDK.
        const cache = cacheFor(modules);
        await mkdir(cache, { recursive: true });
        // Cleanup drops the cache that was opened longest ago.
        const now = new Date();
        await utimes(cache, now, now);
        signal.throwIfAborted();
        const serveBoard: PhoneBuild['board'] = board ? (request, response, origin) => board!(request, response, origin) : undefined;
        return { cwd, cli: join(modules, 'expo/bin/cli'), cache, board: serveBoard };
      },
    });
    active.done = prepare(signal).then(async source => {
      const found: string[] = [];
      for (;;) {
        await fetchPackages([...source.packages ?? [], ...found]);
        try { return await run(source); }
        catch (error) {
          // A package can need another one that no file of the app names. Metro says which.
          const missing = active.link || signal.aborted ? undefined : await absentPackage(error);
          if (!missing || found.includes(missing)) throw error;
          found.push(missing);
          await folder?.close();
          folder = undefined;
        }
      }
    }).catch(error => {
      // Agent stop also works during startup. End the owner's stream normally in that case.
      if (!controller.signal.aborted || requestSignal.aborted) {
        // The assistant already has its QR reply, so nothing else will record a preview that dies later.
        if (assistant && active.link) reporter?.record({ error, step: 'Keep the phone preview running', operation: 'jenzi.preview' });
        throw error;
      }
    }).finally(async () => {
      requestSignal.removeEventListener('abort', abort);
      unwatch?.();
      clearTimeout(active.release);
      controller.abort();
      active.listeners.clear();
      await active.queue?.settled();
      try { await folder?.close(); }
      finally {
        if (session === active) session = undefined;
        onEnd?.();
        onEnded?.();
      }
    });
    return assistant ? Promise.race([active.ready, active.done]) : active.done;
  }

  function status(id: string) {
    return session?.id === id && !session.signal.aborted ? session.link ? 'ready' : 'pending' : 'stopped';
  }

  function otherShare(id: string) {
    if (session && session.id !== id && !session.signal.aborted) return { id: session.id, sessionId: session.sessionId };
  }

  function requireRestart(active: Session) {
    if (active.signal.aborted || active.restartRequired) return;
    active.restartRequired = true;
    if (!active.link?.revision) return;
    for (const notify of active.listeners) notify({ type: 'revision', sessionId: active.sessionId,
      revision: active.link.revision, restartRequired: true });
  }

  function sync(id: string, packagesChanged = false) {
    if (session?.id !== id || session.signal.aborted) return;
    if (packagesChanged) requireRestart(session);
    else if (session.queue) session.queue.request();
    else session.dirty = true;
  }

  function runtime(id: string, sessionId: string) {
    if (session?.id === id && session.sessionId === sessionId && !session.signal.aborted) return session.runtime;
  }

  /** Only the server may resolve a current session to its checked Expo link. */
  function androidShare(id: string, sessionId: string) {
    if (session?.id === id && session.sessionId === sessionId && !session.signal.aborted &&
        session.link?.revision && !session.failed && !session.restartRequired) {
      return { url: session.link.url, signal: session.signal };
    }
  }

  /** Packages of Expo's catalog that this app's preview is fetching right now. */
  const downloading = (id: string) => session?.id === id && !session.signal.aborted ? session.downloading ?? [] : [];

  const sessionId = (id: string) => session?.id === id && !session.signal.aborted ? session.sessionId : undefined;
  const settled = (id: string) => session?.id === id ? session.queue?.settled() : undefined;
  const restartRequired = (id: string) => session?.id === id && Boolean(session.restartRequired);

  async function stop(id: string) {
    if (session?.id !== id) return;
    stops++;
    session.controller.abort();
    await session.done;
  }

  function liveMetro(): { appId: string; pid: number; identity: object } | undefined {
    const active = session;
    const child = active?.metro;
    if (!active || active.signal.aborted || !child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    return { appId: active.id, pid: child.pid, identity: child };
  }

  function checkedRevision(id: string) {
    return session?.id === id && !session.signal.aborted ? session.link?.revision : undefined;
  }

  function assistantSession(id: string) {
    return session?.id === id && session.link && !session.signal.aborted ? session.assistant : undefined;
  }

  async function close() {
    closed = true;
    if (session) await stop(session.id);
  }

  const logs = (id: string) => tails.get(id) ?? '';

  return { open, status, downloading, otherShare, stop, close, liveMetro, checkedRevision, assistantSession, logs, sync, runtime, sessionId, androidShare, settled, restartRequired, removeCache };
}
