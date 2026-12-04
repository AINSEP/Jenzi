/**
 * @module main
 *
 * Jenzi's Electron main process — the assembly point, and deliberately nothing else.
 *
 * Every shell mechanic (single-instance lock, window tracking, protocol handling, sidecar launch,
 * shell operations) comes from `@jini-ai/desktop-host/electron`, which takes the real Electron
 * modules as injected structural surfaces and carries no `electron` dependency of its own
 * (`create-electron-desktop-host.ts:19-32`). Jenzi is the third consumer of that package, after
 * Jini's own `examples/reference-desktop` (`src/main.ts:1-7`) and Tovu-Runner
 * (`src/main/main.ts:16`) — the shape below follows both rather than inventing a third.
 *
 * **This window loads the project-supervisor renderer (`src/renderer/**`), not Vibecoding.** That is a
 * deliberate reversal of this file's first version, which pointed the one window straight at
 * Vibecoding's dev server behind a single shared daemon. Vibecoding is no longer a top-level destination:
 * it is reached only inside a project, alongside that project's Admin
 * (`project-contracts.ts`'s `ProjectUrls`). `daemon-discovery.ts` and `daemon-supervisor.ts` still
 * hold reusable single-daemon-discovery primitives (`discoverLiveDaemon` is reused directly by
 * `project-process.ts`'s per-project readiness probe) but this file no longer calls
 * `attachOrStartDaemon` itself — there is no more single shared daemon for the top-level window to
 * attach to or spawn. `vibecoding-target.ts` is similarly now unused from this file; both are left in
 * place as candidate cleanup rather than deleted as part of this change (flagged, not decided here).
 *
 * **The project supervisor** — `project-registry.ts` (durable, keyed project state),
 * `project-identity.ts` (the argv proof a pid is genuinely a given project's daemon, never merely
 * "a number that exists"), `project-process.ts` (spawn/terminate one project's daemon),
 * `project-storage.ts` (the storage port + drivers a project's database goes through),
 * `credential-vault.ts` (where a vault-backed storage credential actually lives), and
 * `project-supervisor.ts` (the lifecycle verbs plus boot-time reconciliation) — is this app now.
 * `sandbox-runtime.ts` (which Node generated apps run on) is still used, pinned once here and
 * merged into every project's spawn environment.
 *
 * `preload.ts` exposes the supervisor via `contextBridge` (`window.jenzi.projects.*`,
 * `window.jenzi.shell.openExternal`), and `registerProjectIpc` below wires each channel to a real
 * handler. The exposed surface is still deliberately narrow — five project verbs, a change feed,
 * and one origin-checked `openExternal` — not a general IPC free-for-all.
 */
import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from 'electron';
import { existsSync, writeFileSync } from 'node:fs';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createElectronDesktopHost, type ElectronDesktopHostSurfaces } from '@jini-ai/desktop-host/electron';

import { openCredentialVault } from './credential-vault.js';
import {
  LEGACY_DESKTOP_NAME, migrateDataDirectory, rebaseProjectDirectories, resolveDesktopDataDir,
} from './data-directories.js';
import { electronVaultCrypto } from './electron-crypto.js';
import {
  PROJECT_IPC_CHANNELS,
  SHELL_IPC_CHANNELS,
  type CreateProjectInput,
} from './project-contracts.js';
import { openProjectRegistry, resolveRegistryFile } from './project-registry.js';
import { createStorageDrivers } from './project-storage.js';
import { createProjectSupervisor, type ProjectSupervisor } from './project-supervisor.js';
import { prepareSandboxRuntime } from './sandbox-runtime.js';

/**
 * The Jenzi checkout root, from this file's own location — `apps/desktop/dist/main.js`, so three up.
 *
 * `import.meta.url` and never `process.cwd()`: a double-clicked macOS bundle has cwd `/`, and
 * `12-server-reuse-plan.md` §8 point 2 names this as the trap Tovu already paid for. Everything
 * path-shaped in this app derives from here.
 */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** This app's own root — `apps/desktop`, one up from `dist/`. Where the vendored npm and the built
 *  renderer (`dist-renderer/`) live. */
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Where a project's own directory lives — `<sitesRoot>/<id>`, one per project, each holding that
 * project's `JENZI_DATA_DIR` (its sandboxed app, its own `daemon.json`, its own logs).
 *
 * `JENZI_SITES_DIR` mirrors `21-multi-site-architecture.md` §4's recommendation: one env var, the
 * container-volume knob, rather than a family of per-subpath overrides. Repo-root-relative by
 * default, never `process.cwd()`-relative — a double-clicked bundle's cwd is not this checkout.
 *
 * **Sites are customer code** (`21-multi-site-architecture.md` §10 Q3, decided): a project
 * directory must never be committed into this repo. `sites/` is gitignored at the repo root; see
 * that file's comment for why.
 */
const sitesRoot = resolveEnvPath('JENZI_SITES_DIR', path.join(repoRoot, 'sites'));

const desktopName = app.getName();
if (!app.commandLine.hasSwitch('user-data-dir')) {
  // Resolve the default ourselves because Electron's userData getter creates the directory.
  const appDataDir = app.getPath('appData');
  const profileDir = path.join(appDataDir, desktopName);
  const legacyProfileDir = path.join(appDataDir, LEGACY_DESKTOP_NAME);
  const legacyKeyMarker = '.legacy-safe-storage';
  const usesNamedStorageKey = process.platform === 'darwin' || process.platform === 'linux';
  if (usesNamedStorageKey && !existsSync(profileDir) && existsSync(legacyProfileDir)) {
    // Move the marker with the profile so a restart cannot lose the encryption identity.
    try {
      writeFileSync(path.join(legacyProfileDir, legacyKeyMarker), '', { flag: 'a', mode: 0o600 });
    } catch (error) {
      if (!existsSync(path.join(profileDir, legacyKeyMarker))) throw error;
    }
  }
  migrateDataDirectory(profileDir, legacyProfileDir);
  if (usesNamedStorageKey && existsSync(path.join(profileDir, legacyKeyMarker))) {
    // Electron snapshots the name for safeStorage during startup. Keep that key
    // for upgraded profiles so the existing encrypted vault can still be opened.
    app.setPath('userData', profileDir);
    app.setName(LEGACY_DESKTOP_NAME);
  }
}

/** Resolves an absolute path from an environment variable, or `path.resolve`s the fallback when
 *  the variable is unset or blank. @complexity O(1). @overallScore 100/100 */
function resolveEnvPath(envVar: string, fallback: string): string {
  const configured = (process.env[envVar] ?? '').trim();
  return configured.length > 0 ? path.resolve(configured) : path.resolve(fallback);
}

/** Set once, on first `boot()`. IPC handlers below close over this binding rather than receiving it
 *  as a constructor argument, so they can be registered immediately at module load — well before
 *  `app.whenReady()` — without waiting on the async work `boot()` does first. */
let supervisor: ProjectSupervisor | null = null;

function requireSupervisor(): ProjectSupervisor {
  if (supervisor === null) {
    throw new Error('the project supervisor is not ready yet');
  }
  return supervisor;
}

/**
 * Whether `candidate` is safe to hand to `shell.openExternal` — the frozen contract's own
 * requirement: "must refuse anything that is not http/https on loopback."
 *
 * This is the one narrow shell operation the renderer can reach at all, and it is reachable from
 * data this app itself computed (a project's `urls`) as well as, indirectly, from renderer-side
 * code — so it is checked here rather than trusted from the caller.
 *
 * @param candidate - The URL string requested for opening.
 * @returns `true` only for `http:`/`https:` with a loopback hostname.
 * @complexity O(1).
 * @overallScore 100/100
 */
function isOpenableExternalUrl(candidate: string): boolean {
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname === '::1';
}

/**
 * Registers every IPC handler in the frozen contract exactly once, at module load — never inside
 * `boot()`, which can run again after all windows close and the app reactivates on macOS
 * (`app.on('activate', ...)` below), and `ipcMain.handle` throws on a second registration for the
 * same channel. Each handler reads {@link supervisor} at call time rather than at registration
 * time, so registering early and initializing the supervisor later (inside `boot()`) are
 * independent concerns.
 */
function registerProjectIpc(): void {
  ipcMain.handle(PROJECT_IPC_CHANNELS.list, () => requireSupervisor().list());
  ipcMain.handle(PROJECT_IPC_CHANNELS.create, (_event, input: CreateProjectInput) =>
    requireSupervisor().create(input),
  );
  ipcMain.handle(PROJECT_IPC_CHANNELS.start, (_event, id: string) => requireSupervisor().start(id));
  ipcMain.handle(PROJECT_IPC_CHANNELS.stop, (_event, id: string) => requireSupervisor().stop(id));
  ipcMain.handle(PROJECT_IPC_CHANNELS.remove, (_event, id: string) => requireSupervisor().remove(id));
  ipcMain.handle(PROJECT_IPC_CHANNELS.rename, (_event, id: string, name: string) =>
    requireSupervisor().rename(id, name),
  );
  ipcMain.handle(SHELL_IPC_CHANNELS.openExternal, async (_event, url: string) => {
    if (!isOpenableExternalUrl(url)) {
      throw new Error(`refusing to open a non-loopback/non-http(s) URL: ${url}`);
    }
    await shell.openExternal(url);
  });
}
registerProjectIpc();

/** Where the renderer is loaded from, and how to tell if it is actually there yet. */
interface RendererTarget {
  readonly url: string;
  readonly isFile: boolean;
}

/** Continues the `x73` port sequence this repo already uses (vibecoding `:5273`, admin `:5373`, the
 *  daemon `:5473`) — `apps/desktop/vite.config.ts`'s own header records the same reasoning. */
const DEFAULT_RENDERER_DEV_URL = 'http://localhost:5573';

/**
 * Resolves where the project-supervisor renderer is served from.
 *
 * Packaged (`app.isPackaged`): the Vite-built `dist-renderer/index.html`, produced by
 * `pnpm --filter @jenzi/desktop run build:renderer` (`vite.config.ts`'s `base: './'` is what lets it
 * load with no server behind it). Otherwise: `JENZI_DESKTOP_UI_URL`, or the renderer's own dev
 * server default — mirroring `vibecoding-target.ts`'s `resolveVibecodingTarget` override pattern for the
 * same reason: Vite's `strictPort: false` means a second instance of this app's dev server can land
 * on a different port, and that is not discoverable from outside Vite.
 *
 * @returns The target to load and whether it is a `file:` URL (changes how readiness is checked).
 * @complexity O(1).
 * @overallScore 100/100
 */
function resolveRendererTarget(): RendererTarget {
  if (app.isPackaged) {
    const indexPath = path.join(appRoot, 'dist-renderer', 'index.html');
    return { url: `file://${indexPath}`, isFile: true };
  }
  const configured = (process.env.JENZI_DESKTOP_UI_URL ?? '').trim();
  return { url: configured.length > 0 ? configured : DEFAULT_RENDERER_DEV_URL, isFile: false };
}

const rendererTarget = resolveRendererTarget();

/**
 * Whether the renderer is actually reachable — a real HTTP probe in dev, a file existence check
 * when packaged. Checked before the window is pointed at it so a missing dev server or a missing
 * build fails as a clear boot error (caught below, shown via `dialog.showErrorBox`) rather than a
 * blank window or Chromium's own unhelpful `ERR_CONNECTION_REFUSED`/`ERR_FILE_NOT_FOUND` page.
 */
async function isRendererReachable(target: RendererTarget): Promise<boolean> {
  if (target.isFile) {
    try {
      await access(fileURLToPath(target.url));
      return true;
    } catch {
      return false;
    }
  }
  try {
    await fetch(target.url, { signal: AbortSignal.timeout(1_500) });
    return true;
  } catch {
    return false;
  }
}

/** Whether `candidate` is inside the renderer's own origin (dev) or is any `file:` URL (packaged —
 *  a packaged renderer has no server-assigned origin to compare against, so the check narrows to
 *  the scheme instead). Used only to lock navigation; see `createBrowserWindow`. */
function isAllowedNavigationTarget(candidate: string, target: RendererTarget): boolean {
  try {
    const url = new URL(candidate);
    if (target.isFile) return url.protocol === 'file:';
    return url.origin === new URL(target.url).origin;
  } catch {
    return false;
  }
}

/**
 * The live `BrowserWindow`, tracked separately from `host.ports.windowLifecycle`'s own
 * `WindowHandle` — that port is deliberately a thin, backend-agnostic wrapper
 * (`load/show/hide/focus/close`, no `webContents`), so pushing an IPC event to the renderer needs
 * the real Electron object, captured here at creation time.
 */
let mainWindow: BrowserWindow | null = null;

/**
 * The window, with the same hardening Jini's reference shell uses
 * (`examples/reference-desktop/src/main.ts:41-64`), plus this app's own preload and `<webview>`.
 *
 * `sandbox: true` still holds with a preload attached: Electron has supported a sandboxed preload
 * since 28 (this app ships 43), so the ESM-vs-`sandbox:false` tradeoff Tovu-Runner had to make
 * (`src/main/main.ts:63-66`) does not apply here. `webviewTag: true` is load-bearing for the
 * renderer's per-project views: they are real `<webview>` elements, deliberately not iframes, so a
 * customer's generated app never shares this renderer's process or origin — without the flag
 * `<webview>` silently renders nothing. The navigation lock is still the load-bearing part beside
 * both: the renderer talks to a supervisor that spawns daemons, so it must not be able to wander off
 * its own origin, and a `window.open` from anything it renders is denied outright rather than
 * handed to the OS.
 */
function createBrowserWindow(options: Parameters<ElectronDesktopHostSurfaces['createBrowserWindow']>[0]): BrowserWindow {
  const window = new BrowserWindow({
    ...options,
    title: 'Jenzi',
    minWidth: 900,
    minHeight: 640,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    // Centers the traffic lights in the supervisor renderer's own top bar instead of Electron's
    // default, which assumes a much shorter title bar and sits noticeably high in a bar this size.
    // `x: 20` lines the dots' left edge up with that bar's own horizontal padding. The renderer's
    // top bar owns the actual drag region (a `-webkit-app-region: drag` rule on its own markup) —
    // this only positions the traffic lights to sit inside it. Darwin-only: ignored elsewhere.
    trafficLightPosition: process.platform === 'darwin' ? { x: 20, y: 22 } : undefined,
    webPreferences: {
      ...options.webPreferences,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      // `.cjs`, and built by `vite.preload.config.ts` rather than emitted by `tsc`: this package is
      // `"type": "module"`, and Electron cannot load an ESM preload into a `sandbox: true` renderer.
      // It fails silently — no error on either side, `window.jenzi` simply never appears, and the
      // renderer shows `jenziClient.ts`'s bridge-missing state from inside the desktop app. See that
      // config's file doc for the whole constraint.
      preload: path.join(path.dirname(fileURLToPath(import.meta.url)), 'preload.cjs'),
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (isAllowedNavigationTarget(url, rendererTarget)) return;
    event.preventDefault();
  });
  // A `<webview>` tag lets the renderer request guest preferences. Reassert the boundary in the
  // main process before every guest attaches so neither Admin nor model-written app content can
  // obtain Node, a preload bridge, or a relaxed browser sandbox through markup.
  window.webContents.on('will-attach-webview', (_event, webPreferences) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
  });
  window.webContents.on('did-attach-webview', (_event, contents) => {
    const openLoopbackExternally = (url: string) => {
      if (isOpenableExternalUrl(url)) void shell.openExternal(url);
    };
    contents.setWindowOpenHandler(({ url }) => {
      openLoopbackExternally(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      try {
        if (new URL(url).origin === new URL(contents.getURL()).origin) return;
      } catch {
        // An invalid or non-URL target is never a valid in-guest navigation.
      }
      event.preventDefault();
      openLoopbackExternally(url);
    });
  });
  mainWindow = window;
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
  return window;
}

const host = createElectronDesktopHost({
  app,
  protocol,
  shell,
  dialog,
  createBrowserWindow,
} as unknown as ElectronDesktopHostSurfaces);

/**
 * Builds the project supervisor (registry, credential vault, storage drivers) and reconciles it,
 * then points the window at the renderer.
 *
 * Ordering is the point: reconciliation runs *before* the window opens, matching
 * `20-tovu-runner-app-registry-prior-art.md` §3's own rationale — a project card rendered from a
 * row still claiming `'running'` from a killed previous run is a dead end with no exit inside this
 * app, exactly as it would be for Tovu-Runner's `<webview>`.
 */
async function boot(): Promise<void> {
  // Supervisor state is separate from customer projects under sitesRoot.
  const desktopDataDir = resolveDesktopDataDir(repoRoot);
  // Which Node generated apps run on, decided here because this is the process that knows it ships
  // one. `process.execPath` is the Electron binary; `sandbox-runtime.ts` turns it into something a
  // sandbox can spawn as `node`, and each project's daemon receives it as two environment variables
  // merged in by `project-supervisor.ts`'s `start`, never learning where they came from.
  const sandboxRuntime = await prepareSandboxRuntime({
    dataDir: desktopDataDir,
    appRoot,
    electronBin: process.execPath,
  });
  console.log(`[jenzi-desktop] ${sandboxRuntime.summary}`);

  // Initialized once, on whichever `boot()` call is first to run (macOS can call this again via
  // `activate` after every window closes) — never re-initialized, since a second registry load
  // would create a second in-memory copy of state a `write` from the first could then clobber.
  if (supervisor === null) {
    const vaultDir = path.join(desktopDataDir, 'vault');
    const vault = await openCredentialVault({
      vaultFile: path.join(vaultDir, 'credential-vault.json'),
      crypto: electronVaultCrypto,
      sitesRoot,
    });
    const storageDrivers = createStorageDrivers({ vault });
    const registry = await openProjectRegistry({
      registryFile: resolveRegistryFile({ dataDir: desktopDataDir }),
    });
    await rebaseProjectDirectories(registry, repoRoot, sitesRoot);
    supervisor = createProjectSupervisor({
      registry,
      sitesRoot,
      repoRoot,
      spawnEnv: sandboxRuntime.env,
      storageDrivers,
    });
    // Pushed to whichever window is current at send time — a project's status can change from a
    // reconcile or an IPC call this window did not initiate (e.g. a stale row corrected at boot),
    // so the renderer is never left polling for it.
    supervisor.onChange((projects) => {
      mainWindow?.webContents.send(PROJECT_IPC_CHANNELS.changed, projects);
    });
    await supervisor.reconcile();
  }

  if (!(await isRendererReachable(rendererTarget))) {
    throw new Error(
      `Jenzi's renderer is not reachable at ${rendererTarget.url}. ` +
        (app.isPackaged
          ? 'The packaged build is missing dist-renderer/index.html — run `pnpm --filter @jenzi/desktop run build:renderer`.'
          : 'Start it with `pnpm --filter @jenzi/desktop run dev:renderer`, then relaunch.'),
    );
  }
  console.log(`[jenzi-desktop] renderer ${rendererTarget.url}`);

  await host.ports.windowLifecycle.createWindow({
    url: rendererTarget.url,
    width: 1320,
    height: 860,
    show: true,
  });
}

async function openOrFocusWindow(): Promise<void> {
  if (host.ports.windowLifecycle.getMainWindow()) {
    host.ports.windowLifecycle.showMainWindow();
    return;
  }
  await boot();
}

// `claim()` returns false in a second instance, whose only job is to hand focus to the first and
// exit — the pattern `examples/reference-desktop/src/main.ts:70` uses.
if (host.ports.singleInstance.claim(() => host.ports.windowLifecycle.showMainWindow())) {
  app.whenReady().then(() => {
    app.setName(desktopName);
    boot().catch((error: unknown) => {
      // A failed boot is fatal and is shown, not logged into a window nobody opened: at this point
      // there is nothing to render.
      const message = error instanceof Error ? error.message : String(error);
      dialog.showErrorBox('Jenzi could not start', message);
      app.quit();
    });
  }, () => undefined);

  app.on('activate', () => void openOrFocusWindow());

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  // Every project's daemon is deliberately detached from this process's lifetime
  // (`project-process.ts`'s `startProjectProcess` doc) — quitting this shell must not stop anyone's
  // running site, so there is no daemon left for this handler to gracefully stop on the way out.
  // `reconcile()` at the next launch is what finds a still-running project again.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => app.quit());
  }
}
