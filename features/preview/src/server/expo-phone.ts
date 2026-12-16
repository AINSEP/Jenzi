import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
type Files = Record<string, string>;
import type { MetroChild, PhoneBuild } from './expo-phone-lan.ts';
import type { PreviewPhoneRunner } from './expo-host.ts';
import { sdkPackages } from './expo-go-modules.ts';
import { linkedMetroConfig } from './linked.ts';

type LinkedPhone = { files: Files; modules: string; metroConfig: string; mobile: string; board: NonNullable<PhoneBuild['board']> };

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
function phoneResolver(sdkNames: string[], root: string, starterModules?: string) {
  return `
const sdkNames = new Set(${JSON.stringify(sdkNames)});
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
  const lookup = sdkNames.has(pkg) ? { ...context, disableHierarchicalLookup: true,
    nodeModulesPaths: [sdkModules], extraNodeModules: undefined } : context;
  return (resolvePhone ?? context.resolveRequest)(lookup, name, platform);
};
`;
}

export function createPhonePreview({ dataDir, expoModules, expoDependencies, metroConfig, runPhone, expoAppFiles, expoFacesFiles = {} }: {
  dataDir: string; expoModules: string; metroConfig: string; runPhone: PreviewPhoneRunner; expoAppFiles: Files;
  expoDependencies?: Readonly<Record<string, string>>;
  /** The faces layout's pinned package.json, mobile/package.json, mobile/app.json and mobile/index.js. */
  expoFacesFiles?: Files;
}) {
  type Session = { id: string; signal: AbortSignal; controller: AbortController; assistant?: number;
    link?: { url: string; notice?: string; revision?: string }; ready: Promise<void>; done: Promise<void>; metro?: MetroChild };
  let session: Session | undefined;
  let sequence = 0;
  let closed = false;
  let stops = 0;
  /** Raw tail of each app's last Metro output; the tool boundary redacts it. Kept after the session ends. */
  const tails = new Map<string, string>();
  const tailLimit = 16_000;

  // An approved assistant start outlives the turn. A panel joining that share
  // receives the exact checked link and takes over the normal browser lifetime.
  async function follow(current: Session, signal: AbortSignal, send: (url: string, revision: string, notice?: string) => void) {
    const stop = () => current.controller.abort();
    signal.addEventListener('abort', stop, { once: true });
    try {
      await Promise.race([current.ready, current.done]);
      if (current.signal.aborted || !current.link?.revision) return;
      send(current.link.url, current.link.revision, current.link.notice);
      await current.done;
    } finally { signal.removeEventListener('abort', stop); }
  }

  async function open({ id, signal: requestSignal, send, prepare, assistant, joinShare, onEnd }: {
    id: string; signal: AbortSignal; send: (url: string, notice?: string) => void;
    assistant?: 'start' | 'restart'; onEnd?: () => void;
    joinShare?: { session?: number; send: (url: string, revision: string, notice?: string) => void };
    prepare: (signal: AbortSignal) => Promise<{ revision?: string; app: { name: string }; files: Files; linked?: LinkedPhone; layout?: 'src' | 'faces';
      /** node_modules of the packages this app installed itself (workspace.add_package), if any. */
      appModules?: string }>;
  }) {
    requestSignal.throwIfAborted();
    if (closed) throw new Error('The phone preview is closing.');
    if (joinShare && session?.id === id && session.assistant && !session.signal.aborted &&
        (joinShare.session === undefined || session.assistant === joinShare.session)) {
      return follow(session, requestSignal, joinShare.send);
    }
    // A delayed request from the panel must never start a new LAN share.
    if (joinShare?.session !== undefined) throw new Error('That phone preview has stopped.');
    // The same app asking again (a reload, or the page re-running its effects) replaces its own earlier start,
    // even when that start's cancel hasn't reached the server yet. Overlapping requests take turns: each one
    // replaces whichever same-app session holds the slot when it wakes, so the latest request ends up sharing.
    // Another app still waits for the owner.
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
    }
    requestSignal.throwIfAborted();
    if (closed) throw new Error('The phone preview is closing.');
    const dir = join(dataDir, 'expo', 'phone');
    let root: string | undefined;
    const controller = new AbortController();
    const abort = () => controller.abort();
    requestSignal.addEventListener('abort', abort, { once: true });
    const signal = controller.signal;
    let ready!: () => void;
    const active: Session = { id, signal, controller, assistant: assistant && ++sequence,
      ready: new Promise<void>(resolve => { ready = resolve; }), done: Promise.resolve() };
    session = active;
    tails.set(id, '');
    active.done = prepare(signal).then(({ app, files, linked, layout, revision, appModules }) => runPhone({
      signal, clearCache: assistant === 'restart',
      onMetro(child) { active.metro = child; },
      onLog(chunk) { tails.set(id, ((tails.get(id) ?? '') + chunk).slice(-tailLimit)); },
      send(url, notice) {
        signal.throwIfAborted();
        active.link = { url, revision, notice };
        send(url, notice);
        if (assistant) requestSignal.removeEventListener('abort', abort);
        ready();
      },
      async stage({ signal }) {
        await mkdir(dir, { recursive: true });
        root = await realpath(await mkdtemp(join(dir, 'session-')));
        const onFaces = !linked && layout === 'faces';
        const face = linked ? linked.mobile + '/' : onFaces ? faces.mobile + '/' : '';
        const cwd = join(root, face);
        const appPath = face + 'app.json';
        const configPath = face + 'metro.config.cjs';
        const scaffold = onFaces ? expoFacesFiles : expoAppFiles;
        // The app's own files win: its app.json (plugins, permissions, scheme, icons), package.json (main, e.g.
        // expo-router/entry) and index.js. Keep Markdown assets while excluding project documentation.
        const projectFiles = linked ? linked.files : {
          ...scaffold, ...Object.fromEntries(Object.entries(files).filter(([path]) =>
            !/\.md$/i.test(path) || path.startsWith(face + 'assets/'))),
        };
        const settings = phoneSettings(projectFiles[appPath]!, linked ? undefined : scaffold[appPath], app.name, id);
        // A classic entry (src/App.tsx) or an expo-router app (app/ routes) both run.
        if (!projectFiles[face + 'src/App.tsx'] && !Object.keys(projectFiles).some(path => path.startsWith(face + 'app/'))) {
          throw new Error('Build an Expo app in this workspace before opening the phone preview.');
        }
        // A faces app gets a Both app's Metro config: it watches core/ and keeps core/ off platform imports.
        // Linked apps run Expo and React from the same SDK as Mobile. Keep starter-only packages
        // reachable without letting a starter importer pick a second React from its ancestors.
        const metro = (linked ? linked.metroConfig : onFaces ? linkedMetroConfig(faces) : metroConfig + '\n'
          + "const phoneModules = require('node:fs').realpathSync(resolve(__dirname, 'node_modules'));\n"
          + 'config.watchFolders = [phoneModules]; config.resolver.nodeModulesPaths = [phoneModules];\n')
          + phoneResolver(Object.keys(await sdkPackages(expoModules, expoDependencies)), '../'.repeat(face.split('/').length - 1), linked?.modules);
        const staged = { ...projectFiles, [appPath]: settings, [configPath]: metro };
        // A pre-ports Web app may have no shared files yet. Metro requires every watch folder to exist.
        if (onFaces) await mkdir(join(root, faces.core), { recursive: true });
        await symlink(expoModules, join(root, 'node_modules'), 'dir');
        if (!linked && appModules && await stat(appModules).then(entry => entry.isDirectory(), () => false)) {
          await symlink(appModules, join(root, 'app_modules'), 'dir');
        }
        await Promise.all(Object.entries(staged).map(async ([path, content]) => {
          const dest = join(root!, path);
          await mkdir(dirname(dest), { recursive: true });
          await writeFile(dest, content);
        }));
        signal.throwIfAborted();
        return { cwd, cli: join(expoModules, 'expo/bin/cli'), board: linked?.board };
      },
    })).catch(error => {
      // Agent stop also works during startup. End the owner's stream normally in that case.
      if (!controller.signal.aborted || requestSignal.aborted) throw error;
    }).finally(async () => {
      requestSignal.removeEventListener('abort', abort);
      try { if (root) await rm(root, { recursive: true, force: true }); }
      finally {
        if (session === active) session = undefined;
        onEnd?.();
      }
    });
    return assistant ? Promise.race([active.ready, active.done]) : active.done;
  }

  function status(id: string) {
    return session?.id === id && !session.signal.aborted ? session.link ? 'ready' : 'pending' : 'stopped';
  }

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

  return { open, status, stop, close, liveMetro, checkedRevision, assistantSession, logs };
}
