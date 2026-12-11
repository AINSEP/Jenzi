import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
type Files = Record<string, string>;
import type { MetroChild, PhoneBuild } from './expo-phone-lan.ts';
import type { PreviewPhoneRunner } from './expo-host.ts';

type LinkedPhone = { files: Files; modules: string; metroConfig: string; board: NonNullable<PhoneBuild['board']> };

export function createPhonePreview({ dataDir, expoModules, metroConfig, runPhone, expoAppFiles }: {
  dataDir: string; expoModules: string; metroConfig: string; runPhone: PreviewPhoneRunner; expoAppFiles: Files;
}) {
  type Session = { id: string; signal: AbortSignal; controller: AbortController; ready: boolean; done: Promise<void>; metro?: MetroChild };
  let session: Session | undefined;

  async function open({ id, signal: requestSignal, send, prepare }: {
    id: string; signal: AbortSignal; send: (url: string) => void;
    prepare: (signal: AbortSignal) => Promise<{ app: { name: string }; files: Files; linked?: LinkedPhone }>;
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
    active.done = prepare(signal).then(({ app, files, linked }) => runPhone({
      signal,
      onMetro(child) { active.metro = child; },
      send(url) {
        signal.throwIfAborted();
        active.ready = true;
        send(url);
      },
      async stage({ signal }) {
        await mkdir(dir, { recursive: true });
        root = await realpath(await mkdtemp(join(dir, 'session-')));
        const cwd = linked ? join(root, 'apps/mobile') : root;
        const appPath = linked ? 'apps/mobile/app.json' : 'app.json';
        const configPath = linked ? 'apps/mobile/metro.config.cjs' : 'metro.config.cjs';
        const modules = linked?.modules ?? expoModules;
        const config = JSON.parse((linked?.files ?? expoAppFiles)[appPath]);
        config.expo.name = app.name;
        const projectFiles = linked ? linked.files : {
          ...Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith('src/'))), ...expoAppFiles,
        };
        if (!(linked ? projectFiles['apps/mobile/src/App.tsx'] : projectFiles['src/App.tsx'])) {
          throw new Error('Build an Expo app in this workspace before opening the phone preview.');
        }
        const staged = { ...projectFiles, [appPath]: JSON.stringify(config),
          [configPath]: (linked?.metroConfig ?? metroConfig) + '\n'
            + (linked ? '' : "const phoneModules = require('node:fs').realpathSync(resolve(__dirname, 'node_modules'));\n"
              + 'config.watchFolders = [phoneModules]; config.resolver.nodeModulesPaths = [phoneModules];\n')
            // SDK 58's dev transform injects its public env module into imports from app source.
            + "allowed.add('expo/virtual/env'); allowed.add('react/jsx-dev-runtime');\n",
        };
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

  return { open, status, stop, liveMetro };
}
