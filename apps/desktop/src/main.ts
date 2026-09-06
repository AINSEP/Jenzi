/**
 * @module main
 *
 * Zana's Electron main process — the assembly point, and deliberately nothing else.
 *
 * Every shell mechanic (single-instance lock, window tracking, protocol handling, sidecar launch,
 * shell operations) comes from `@jini-ai/desktop-host/electron`, which takes the real Electron
 * modules as injected structural surfaces and carries no `electron` dependency of its own
 * (`create-electron-desktop-host.ts:19-32`). Zana is the third consumer of that package, after
 * Jini's own `examples/reference-desktop` (`src/main.ts:1-7`) and Tovu-Runner
 * (`src/main/main.ts:16`) — the shape below follows both rather than inventing a third.
 *
 * The four files beside this one hold the decisions: `daemon-discovery.ts` (is a daemon there, and
 * do we believe it), `daemon-supervisor.ts` (attach or spawn, and who may stop it),
 * `studio-target.ts` (which origin serves Studio, and what that costs), and `sandbox-runtime.ts`
 * (which Node generated apps run on). They are Electron-free on purpose, so the parts worth testing
 * do not need a display — `sandbox-runtime.ts` takes the Electron binary as a parameter for exactly
 * that reason, even though this is the only process that could supply it.
 *
 * No preload and no `ipcMain` handlers: this skeleton exposes no privileged surface to the
 * renderer, so a bridge would be a hole with nothing behind it. `19-desktop-app-design.md` §6 lists
 * what has to exist before one is added.
 */
import { app, BrowserWindow, dialog, protocol, shell } from 'electron';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createElectronDesktopHost, type ElectronDesktopHostSurfaces } from '@jini-ai/desktop-host/electron';

import { resolveDataDir } from './daemon-discovery.js';
import { attachOrStartDaemon, type DaemonAttachment } from './daemon-supervisor.js';
import { prepareSandboxRuntime } from './sandbox-runtime.js';
import {
  markAsDesktopShell,
  probeStudio,
  renderStudioUnreachablePage,
  resolveStudioTarget,
  spawnedDaemonOriginEnv,
} from './studio-target.js';

/**
 * The Zana checkout root, from this file's own location — `apps/desktop/dist/main.js`, so three up.
 *
 * `import.meta.url` and never `process.cwd()`: a double-clicked macOS bundle has cwd `/`, and
 * `12-server-reuse-plan.md` §8 point 2 names this as the trap Tovu already paid for. Everything
 * path-shaped in this app derives from here.
 */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** This app's own root — `apps/desktop`, one up from `dist/`. Where the vendored npm lives. */
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const dataDir = resolveDataDir({ repoRoot });
const studio = resolveStudioTarget();

/** Captured daemon output. Under `dataDir` so it sits beside the state it describes. */
const daemonLogPath = path.join(dataDir, 'logs', 'daemon.log');

let attachment: DaemonAttachment | null = null;

/**
 * The window, with the same hardening Jini's reference shell uses
 * (`examples/reference-desktop/src/main.ts:41-64`).
 *
 * `sandbox: true` is affordable here precisely because there is no preload — Tovu-Runner has to run
 * `sandbox: false` to load an ESM preload (`src/main/main.ts:63-66`), and this shell has no reason
 * to pay that. The navigation lock is the load-bearing part: the renderer holds a page that talks to
 * a daemon which spawns agent CLIs, so it must not be able to wander off its origin, and a
 * `window.open` from anything it renders is denied outright rather than handed to the OS.
 */
function createBrowserWindow(options: Parameters<ElectronDesktopHostSurfaces['createBrowserWindow']>[0]): BrowserWindow {
  const window = new BrowserWindow({
    ...options,
    title: 'Zana',
    minWidth: 900,
    minHeight: 640,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    // Centers the traffic lights in Studio's TopBar (`apps/studio/src/styles/app.css`'s
    // `.topbar`, ~58px tall) instead of Electron's default, which assumes a much shorter title
    // bar and sits noticeably high in a bar this size. `x: 20` lines the dots' left edge up with
    // the topbar's own 20px horizontal padding, so the wordmark's reserved inset
    // (`.app--desktop .topbar` in `app.css`) reads as one consistent margin rather than two
    // different ones stacked. Darwin-only: the property is ignored outside `hiddenInset`.
    trafficLightPosition: process.platform === 'darwin' ? { x: 20, y: 22 } : undefined,
    webPreferences: {
      ...options.webPreferences,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    // The diagnostic page is a `data:` URL, which has a null origin and would fail this test; it
    // never navigates, so only the Studio origin needs to pass.
    try {
      if (new URL(url).origin === studio.origin) return;
    } catch {
      // An unparseable target is denied along with everything else.
    }
    event.preventDefault();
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
 * Brings the daemon up (or joins one) and points the window at Studio.
 *
 * Ordering is the point: the daemon is resolved *before* the window is created, so the diagnostic
 * page can report which half failed. A window that opens first and then discovers it has no backend
 * has already shown the user a broken app.
 */
async function boot(): Promise<void> {
  await mkdir(path.dirname(daemonLogPath), { recursive: true });
  const { createNodeSidecarLauncher } = await import('@jini-ai/desktop-host');

  // Which Node generated apps run on, decided here because this is the process that knows it ships
  // one. `process.execPath` is the Electron binary; `sandbox-runtime.ts` turns it into something a
  // sandbox can spawn as `node`, and the daemon receives it as two environment variables and never
  // learns where they came from.
  //
  // This only reaches a daemon *this* shell starts. Attaching to a daemon someone else launched
  // leaves that daemon on whatever runtime it resolved for itself, which is correct — its sandboxes
  // are not this shell's to re-point.
  const sandboxRuntime = await prepareSandboxRuntime({
    dataDir,
    appRoot,
    electronBin: process.execPath,
  });
  console.log(`[zana-desktop] ${sandboxRuntime.summary}`);

  attachment = await attachOrStartDaemon({
    dataDir,
    repoRoot,
    launcher: createNodeSidecarLauncher(),
    allowedOrigins: spawnedDaemonOriginEnv({ origin: studio.origin }),
    env: { ...process.env, ...sandboxRuntime.env },
    logPath: daemonLogPath,
    onUnexpectedExit: ({ code, signal }) => {
      console.error(`[zana-desktop] daemon exited unexpectedly (code=${code}, signal=${signal ?? 'none'}) — see ${daemonLogPath}`);
    },
  });

  console.log(
    `[zana-desktop] daemon ${attachment.url} (${attachment.owned ? 'started by this shell' : 'already running'}` +
      `${attachment.pid === undefined ? '' : `, pid ${attachment.pid}`})`,
  );
  console.log(`[zana-desktop] dataDir ${dataDir}`);

  const studioUp = await probeStudio({ url: studio.url });
  const target = studioUp
    ? markAsDesktopShell({ url: studio.url })
    : `data:text/html;charset=utf-8,${encodeURIComponent(
        renderStudioUnreachablePage({ url: studio.url, daemonUrl: attachment.url }),
      )}`;
  console.log(`[zana-desktop] studio ${studio.url}${studioUp ? '' : ' — not reachable, showing diagnostics'}`);

  await host.ports.windowLifecycle.createWindow({ url: target, width: 1320, height: 860, show: true });
}

async function openOrFocusWindow(): Promise<void> {
  if (host.ports.windowLifecycle.getMainWindow()) {
    host.ports.windowLifecycle.showMainWindow();
    return;
  }
  await boot();
}

/**
 * Stops the daemon only if this shell started it.
 *
 * The single most important line in this file for the parallel-testing requirement: quitting the
 * desktop app must not take down a daemon the browser is using. {@link DaemonAttachment.stop} is a
 * no-op for an attached daemon, so the decision is already recorded by the time it is called here.
 */
async function shutdown(): Promise<void> {
  const current = attachment;
  attachment = null;
  await current?.stop();
}

// `claim()` returns false in a second instance, whose only job is to hand focus to the first and
// exit — the pattern `examples/reference-desktop/src/main.ts:70` uses.
if (host.ports.singleInstance.claim(() => host.ports.windowLifecycle.showMainWindow())) {
  app.whenReady().then(() => {
    boot().catch((error: unknown) => {
      // A failed boot is fatal and is shown, not logged into a window nobody opened: at this point
      // either no daemon could be reached or none could be started, and there is nothing to render.
      const message = error instanceof Error ? error.message : String(error);
      dialog.showErrorBox('Zana could not start', `${message}\n\nDaemon log: ${daemonLogPath}`);
      app.quit();
    });
  }, () => undefined);

  app.on('activate', () => void openOrFocusWindow());

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  // `before-quit` rather than `will-quit`: the daemon stop is async, and this is the last hook that
  // can hold the quit open for it.
  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    shutdown()
      .catch((error: unknown) => console.error('[zana-desktop] daemon shutdown failed —', error))
      .finally(() => app.quit());
  });

  // `before-quit` covers Cmd-Q and the last window closing. It does NOT cover a signal: measured —
  // a `SIGTERM` to the Electron process ended the shell and left the spawned daemon running, still
  // holding its port and its discovery record. That matters because `npm run dev` and every
  // process supervisor stop their child exactly this way. Routing the signal through `app.quit()`
  // reaches `before-quit` and gets the same graceful stop a Cmd-Q does.
  //
  // A `SIGKILL` still orphans the daemon, and nothing in this process can change that. It is
  // survivable rather than silent for a reason that belongs to `daemon-discovery.ts`: the next
  // shell's record-plus-health probe finds the orphan alive and **attaches** to it instead of
  // spawning a second daemon onto the same `dataDir`. Recovery here is a property of the discovery
  // design, not of this handler.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => app.quit());
  }
}
