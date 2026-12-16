import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
type Files = Record<string, string>;
import type { MetroChild, PhoneBuild } from './expo-phone-lan.ts';
import type { PreviewPhoneRunner } from './expo-host.ts';
import { linkedMetroConfig } from './linked.ts';

type LinkedPhone = { files: Files; modules: string; metroConfig: string; mobile: string; board: NonNullable<PhoneBuild['board']> };

/** A Mobile app on Both's layout (spec web-mobile-both, slice 2b): the phone face in mobile/, shared code in core/. */
const faces = { core: 'core', mobile: 'mobile', source: /^(?:mobile\/src|core)\// };

export function createPhonePreview({ dataDir, expoModules, metroConfig, runPhone, expoAppFiles, expoFacesFiles = {} }: {
  dataDir: string; expoModules: string; metroConfig: string; runPhone: PreviewPhoneRunner; expoAppFiles: Files;
  /** The faces layout's pinned package.json, mobile/package.json, mobile/app.json and mobile/index.js. */
  expoFacesFiles?: Files;
}) {
  type Session = { id: string; signal: AbortSignal; controller: AbortController; ready: boolean; revision?: string; done: Promise<void>; metro?: MetroChild };
  let session: Session | undefined;
  /** Raw tail of each app's last Metro output; the tool boundary redacts it. Kept after the session ends. */
  const tails = new Map<string, string>();
  const tailLimit = 16_000;

  async function open({ id, signal: requestSignal, send, prepare }: {
    id: string; signal: AbortSignal; send: (url: string, notice?: string) => void;
    prepare: (signal: AbortSignal) => Promise<{ revision?: string; app: { name: string }; files: Files; linked?: LinkedPhone; layout?: 'src' | 'faces' }>;
  }) {
    // The same app asking again (a reload, or the page re-running its effects) replaces its own earlier start,
    // even when that start's cancel hasn't reached the server yet. Overlapping requests take turns: each one
    // replaces whichever same-app session holds the slot when it wakes, so the latest request ends up sharing.
    // Another app still waits for the owner.
    while (session) {
      const current = session;
      if (current.id === id) current.controller.abort();
      else if (!current.signal.aborted) throw new Error('Close the other phone preview in Jenzi before opening a new one.');
      await current.done.catch(() => {});
      requestSignal.throwIfAborted();
    }
    requestSignal.throwIfAborted();
    const dir = join(dataDir, 'expo', 'phone');
    let root: string | undefined;
    const controller = new AbortController();
    const signal = AbortSignal.any([requestSignal, controller.signal]);
    const active: Session = { id, signal, controller, ready: false, done: Promise.resolve() };
    session = active;
    tails.set(id, '');
    active.done = prepare(signal).then(({ app, files, linked, layout, revision }) => runPhone({
      signal,
      onMetro(child) { active.metro = child; },
      onLog(chunk) { tails.set(id, ((tails.get(id) ?? '') + chunk).slice(-tailLimit)); },
      send(url, notice) {
        signal.throwIfAborted();
        active.ready = true;
        active.revision = revision;
        send(url, notice);
      },
      async stage({ signal }) {
        await mkdir(dir, { recursive: true });
        root = await realpath(await mkdtemp(join(dir, 'session-')));
        const onFaces = !linked && layout === 'faces';
        const face = linked ? linked.mobile + '/' : onFaces ? faces.mobile + '/' : '';
        const cwd = join(root, face);
        const appPath = face + 'app.json';
        const configPath = face + 'metro.config.cjs';
        const modules = linked?.modules ?? expoModules;
        const scaffold = onFaces ? expoFacesFiles : expoAppFiles;
        const config = JSON.parse((linked?.files ?? scaffold)[appPath]);
        config.expo.name = app.name;
        const sourcePath = onFaces ? (path: string) => faces.source.test(path) : (path: string) => path.startsWith('src/');
        const projectFiles = linked ? linked.files : {
          ...Object.fromEntries(Object.entries(files).filter(([path]) => sourcePath(path))), ...scaffold,
        };
        if (!projectFiles[face + 'src/App.tsx']) {
          throw new Error('Build an Expo app in this workspace before opening the phone preview.');
        }
        // A faces app gets a Both app's Metro config: it watches core/ and keeps core/ off platform imports.
        const metro = linked ? linked.metroConfig + '\n' : onFaces ? linkedMetroConfig(faces) : metroConfig + '\n'
          + "const phoneModules = require('node:fs').realpathSync(resolve(__dirname, 'node_modules'));\n"
          + 'config.watchFolders = [phoneModules]; config.resolver.nodeModulesPaths = [phoneModules];\n';
        const staged = { ...projectFiles, [appPath]: JSON.stringify(config), [configPath]: metro };
        // A pre-ports Web app may have no shared files yet. Metro requires every watch folder to exist.
        if (onFaces) await mkdir(join(root, faces.core), { recursive: true });
        await symlink(modules, join(root, 'node_modules'), 'dir');
        await Promise.all(Object.entries(staged).map(async ([path, content]) => {
          const dest = join(root!, path);
          await mkdir(dirname(dest), { recursive: true });
          await writeFile(dest, content);
        }));
        signal.throwIfAborted();
        return { cwd, cli: join(modules, 'expo/bin/cli'), board: linked?.board };
      },
    })).catch(error => {
      // Agent stop also works during startup. End the owner's stream normally in that case.
      if (!controller.signal.aborted) throw error;
    }).finally(async () => {
      try { if (root) await rm(root, { recursive: true, force: true }); }
      finally { if (session === active) session = undefined; }
    });
    return active.done;
  }

  function status(id: string) {
    return session?.id === id && !session.signal.aborted ? session.ready ? 'ready' : 'pending' : 'stopped';
  }

  async function stop(id: string) {
    if (session?.id !== id) return;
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
    return session?.id === id && !session.signal.aborted ? session.revision : undefined;
  }

  const logs = (id: string) => tails.get(id) ?? '';

  return { open, status, stop, liveMetro, checkedRevision, logs };
}
