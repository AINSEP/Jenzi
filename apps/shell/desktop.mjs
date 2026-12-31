import * as electron from 'electron';
import { app, BrowserWindow, dialog, ipcMain, session, shell as systemShell } from 'electron';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { bindUpdateHost, desktopUpdates } from './composition/desktop/updates.ts';
import { bindMemoryHost } from './composition/desktop/memory-host.ts';
import { bindDesktopCrashes } from './composition/desktop/crashes.ts';
import { bindDesktopMemory } from './composition/desktop/memory-sampler.ts';
import { bindStorageFlush } from './composition/desktop/storage-flush.ts';
import { bindSidebarPreferencesHost } from './composition/desktop/sidebar-preferences-host.ts';
import { bindSpeechHost } from './composition/desktop/speech-host.ts';
import { bundleOwnerPreload } from './composition/desktop/owner-preload.mjs';
import { capturePhone } from './composition/desktop/phone-capture.ts';
import { renderBrowserPreview } from './composition/desktop/browser-capture.ts';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startElectronLocalCrashCapture } from '@jini-ai/desktop-host/electron';
import { createAppWindow } from '@jini-ai/desktop-host/electron/windows';
import { installAppWindowNavigationPolicy } from '@jini-ai/desktop-host/electron/navigation-policy';
import { createShutdownTracker, decideBeforeQuit, routeQuitSignals } from '@jini-ai/desktop-host/shutdown';
import { isSessionPath } from './server/browser-session.mjs';
import { startShell, startupPhase } from './server/start.mjs';
import { createPortPlan } from './server/port-plan.ts';
import { isMcpSignInPath } from './server/mcp-sign-in-paths.ts';
import { appIdPattern } from './src/shared/contracts.ts';
import { livePreviewPath, livePreviewRoute } from './src/shared/paths.ts';
import { pagePaths } from './src/shared/shell-pages.ts';
import { applyDesktopDockIcon, desktopIconPath, desktopName, prepareDesktopBundle, startFailureNotice } from './desktop-brand.mjs';

const preloadPath = fileURLToPath(new URL('./preview-preload.cjs', import.meta.url));
const ownerPaths = Object.values(pagePaths);

/** @param {import('./server/port-plan.ts').PortPlan} portPlan */
function pickCdpPort(portPlan) {
  // Chromium reads its switch before Electron's ready event. Probe synchronously, then
  // confirm that this desktop owns the chosen listener once the window is up.
  const probe = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import { createServer } from 'node:net';
    const { createPortPlan, listenTcp } = await import(process.argv[1]);
    const plan = createPortPlan();
    const server = createServer();
    const lease = await plan.bind('CDP', {
      start: port => listenTcp(server, port, '127.0.0.1'),
      stop: () => new Promise(resolve => server.close(resolve)),
    }).catch(error => {
      if (error.message === plan.exhausted('CDP').message) return;
      throw error;
    });
    if (lease) {
      await lease.stop();
      console.log(lease.port);
    }
  `, new URL('./server/port-plan.ts', import.meta.url).href], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 5_000,
  });
  if (probe.status !== 0) throw new Error('Could not check for a free CDP port. Set JENZI_CDP_PORT to a free port or off.');
  const port = Number(probe.stdout.trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw portPlan.exhausted('CDP');
  return String(port);
}

/** @param {import('./server/port-plan.ts').PortPlan} portPlan */
function configureCdp(portPlan) {
  const portSwitch = 'remote-debugging-port';
  let port = process.env.JENZI_CDP_PORT
    ?? (app.commandLine.getSwitchValue(portSwitch) || 'off');
  if (port === 'auto') port = portPlan.ownerDefaults ? '9420' : pickCdpPort(portPlan);
  app.commandLine.removeSwitch('remote-debugging-pipe');
  if (port === 'off') {
    app.commandLine.removeSwitch(portSwitch);
    return;
  }
  // Electron's TCP DevTools listener binds to 127.0.0.1, not a configurable address.
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) >= 65535) {
    throw new Error('JENZI_CDP_PORT must be a port number from 1 to 65534 or off.');
  }
  app.commandLine.appendSwitch(portSwitch, String(Number(port)));
  return Number(port);
}

/** @param {string} url @param {string} targetId */
async function confirmCdp(url, targetId) {
  // Electron can continue after a bind failure. A response alone could belong to another app.
  const deadline = Date.now() + 3_000;
  do {
    try {
      const response = await fetch(`${url}/json/list`, { redirect: 'error', signal: AbortSignal.timeout(500) });
      const targets = response.ok ? await response.json() : undefined;
      if (Array.isArray(targets) && targets.some(target => target?.id === targetId)) return;
    } catch {
      // The DevTools thread may still be starting.
    }
    await sleep(100);
  } while (Date.now() < deadline);
  throw new Error(`Could not start CDP at ${url}. The port may already be in use. Set JENZI_CDP_PORT to a free port or off.`);
}

/** Jini keeps outside pages out of this window and hands over their web links. The system browser opens them. */
/** @param {{url: string}} link */
function openInBrowser({ url }) {
  void systemShell.openExternal(url).catch(error => console.error('Could not open the link in the browser.', error));
}

/** Use the same window factory and navigation boundary for the shell and its preview. */
/** @param {{url: string, title: string, width?: number, height?: number, minWidth?: number, minHeight?: number, preload?: string}} options */
function openWindow({ url, title, width = 1440, height = 900, minWidth = 1024, minHeight = 700, preload = preloadPath }) {
  return createAppWindow({ url, title, preloadPath: preload, ports: {
    createBrowserWindow({ webPreferences, ...options }) {
      return new BrowserWindow({ ...options, icon: desktopIconPath, width, height, minWidth, minHeight, useContentSize: true, webPreferences });
    },
    installNavigationPolicy({ contents, appOrigin }) {
      // An MCP sign-in opens in the owner's default browser, where their accounts are.
      installAppWindowNavigationPolicy({ contents, appOrigin, openExternal: openInBrowser,
        isExternalSignInUrl: ({ url }) => URL.canParse(url) && isMcpSignInPath(new URL(url).pathname) });
    },
  } });
}

/** Bind native preview actions to the main frame of the current shell or its own pop-out. */
/** @param {Awaited<ReturnType<typeof startShell>>} shell
 * @param {{ownerPreload: string, isQuitting: () => boolean, shutdown: ReturnType<typeof createShutdownTracker>}} options */
function bindPreviewWindows(shell, { ownerPreload, isQuitting, shutdown }) {
  /** @type {BrowserWindow | undefined} */
  let owner;
  /** @type {{ window: BrowserWindow, appId: string } | undefined} */
  let preview;

  /** @param {import('electron').IpcMainInvokeEvent} event
   * @param {BrowserWindow | undefined} window
   * @param {(path: string) => boolean} allowed */
  function isSender(event, window, allowed) {
    const frame = event.senderFrame;
    if (!window || !frame || event.sender !== window.webContents || frame !== event.sender.mainFrame) return false;
    const url = new URL(frame.url);
    return url.origin === shell.url && allowed(url.pathname);
  }

  /** @param {import('electron').IpcMainInvokeEvent} event */
  const fromOwner = (event) => isSender(event, owner, (path) => path !== livePreviewRoute);

  ipcMain.handle('jenzi:preview:open', async (event, appId) => {
    if (!fromOwner(event) || typeof appId !== 'string' || !appIdPattern.test(appId)) throw new Error('Invalid preview request.');
    const app = await shell.readApp(appId);
    if (!fromOwner(event)) throw new Error('Jenzi closed before opening the preview.');
    if (preview?.appId === appId) {
      preview.window.focus();
      return;
    }
    const previous = preview;
    const size = app.platform === 'expo'
      ? { width: 420, height: 780, minWidth: 340, minHeight: 520 }
      : { width: 1100, height: 780, minWidth: 560, minHeight: 420 };
    const previewWindowId = randomUUID();
    const window = openWindow({ ...size, url: shell.url + livePreviewPath(appId) + '&previewWindow=' + previewWindowId, title: `${app.name} — Preview` });
    const entry = { window, appId };
    preview = entry;
    previous?.window.close();
    window.once('closed', () => {
      // A native pop-out close with the owner still open is deliberate. Owner teardown and quit are not.
      if (!isQuitting() && owner && !owner.isDestroyed()) {
        void shutdown.track({ promise: shell.closePreviewWindow(previewWindowId) });
      }
      if (preview !== entry) return;
      preview = undefined;
      if (!owner || owner.isDestroyed()) return;
      owner.webContents.send('jenzi:preview:closed', appId);
      owner.focus();
    });
  });
  ipcMain.handle('jenzi:preview:close', (event) => {
    if (!fromOwner(event)) throw new Error('Invalid preview request.');
    preview?.window.close();
  });
  ipcMain.handle('jenzi:preview:current', (event) => {
    if (!fromOwner(event)) throw new Error('Invalid preview request.');
    return preview?.appId;
  });
  ipcMain.handle('jenzi:preview:capture-phone', async (event, appId, html, screen) => {
    const ownerRef = () => fromOwner(event) ? new URL(event.sender.getURL()).searchParams.get('app') : undefined;
    const ref = ownerRef();
    if (!ref || typeof appId !== 'string' || !appIdPattern.test(appId)) throw new Error('Invalid phone capture window.');
    const appRef = ref === appId ? appId : (await shell.readApp(appId).catch(() => undefined))?.slug;
    const ownsApp = () => ref === appRef && ownerRef() === ref;
    if (!ownsApp()) throw new Error('Invalid phone capture window.');
    const png = await capturePhone(html, screen);
    if (!ownsApp()) throw new Error('The active app changed.');
    return png;
  });
  // The agent's Design screenshot of the preview: real pixels from the window that shows it.
  ipcMain.handle('jenzi:preview:capture', async (event, rect) => {
    const mine = isSender(event, owner, (path) => path !== livePreviewRoute) || isSender(event, preview?.window, (path) => path === livePreviewRoute);
    const [x, y, width, height] = [rect?.x, rect?.y, rect?.width, rect?.height];
    if (!mine || ![x, y, width, height].every(Number.isFinite) || width < 1 || height < 1 || width > 8000 || height > 8000) throw new Error('Invalid preview request.');
    const image = await event.sender.capturePage({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });
    return image.toPNG();
  });
  ipcMain.handle('jenzi:preview:return', (event) => {
    if (!isSender(event, preview?.window, (path) => path === livePreviewRoute)) throw new Error('Invalid preview request.');
    preview?.window.close();
  });

  const ownerContents = () => owner && !owner.isDestroyed() ? owner.webContents : undefined;
  const closeSpeech = bindSpeechHost({ ipcMain, session: session.defaultSession, origin: shell.url, paths: ownerPaths,
    ownerContents, port: shell.speechPort });
  const open = () => {
    const window = openWindow({ url: shell.url, title: 'Jenzi', preload: ownerPreload });
    owner = window;
    window.once('closed', () => {
      owner = undefined;
      preview?.window.close();
    });
    return window;
  };
  return { open, closeSpeech, ownerContents };
}

/** @param {{speechPort?: Parameters<typeof bindSpeechHost>[0]['port'], signedRelease?: Parameters<typeof desktopUpdates>[0]['signedRelease']}} [options] */
export async function startDesktop({ speechPort, signedRelease } = {}) {
  app.setName(desktopName);
  if (process.env.JENZI_ELECTRON_PROFILE) app.setPath('userData', process.env.JENZI_ELECTRON_PROFILE);
  const initialPortPlan = createPortPlan();
  const cdpPort = configureCdp(initialPortPlan);
  const portPlan = cdpPort === undefined ? initialPortPlan : createPortPlan(undefined, undefined, cdpPort);
  const cdpURL = cdpPort === undefined ? undefined : `http://127.0.0.1:${cdpPort}`;
  // Enable local-only dumps before Electron is ready. Import the previous launch's
  // saved reports when the trace writer is available and before it opens its reader.
  const electronModule = /** @type {typeof electron & { default?: typeof electron }} */ (electron);
  (electronModule.crashReporter ?? electronModule.default?.crashReporter)?.start({ uploadToServer: false });
  // Electron's ESM entry must finish evaluating before `ready` fires. Do not await this at top level.
  await startupPhase('electron-ready', () => app.whenReady());
  applyDesktopDockIcon({ dock: app.dock });
  const ownerPreload = await startupPhase('preload', () => bundleOwnerPreload({ origin: `http://127.0.0.1:${portPlan.shellPort}`,
    preloadPath, ownerPaths, userData: app.getPath('userData') }));
  /** @type {Parameters<typeof bindDesktopMemory>[0]} */
  let readPreviews = () => ({ sharedAppIds: [], owned: [] });
  const readMemorySnapshot = bindDesktopMemory(() => readPreviews());
  const shell = await startShell({
    packaged: app.isPackaged,
    renderBrowserPreview, speechPort,
    portPlan, readMemorySnapshot, warmCliInventory: true,
    importSavedCrashes: fatal => startElectronLocalCrashCapture({
      fatal, directory: app.getPath('crashDumps'), start: () => {},
      onFailure: () => console.warn('[Jenzi] A saved desktop crash could not be imported.'),
    }),
    defaultDataDir: join(app.getPath('userData'), 'workspace'),
    folderPicker: { available: true, async pick() {
      const owner = BrowserWindow.getAllWindows().find((window) => URL.parse(window.webContents.getURL())?.pathname !== livePreviewRoute);
      const options = /** @type {import('electron').OpenDialogOptions} */ ({ title: 'Choose a folder', properties: ['openDirectory'] });
      const result = await (owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options));
      return result.canceled ? null : result.filePaths[0] ?? null;
    } },
  });
  bindDesktopCrashes(app, shell.recordDesktopCrash);
  bindStorageFlush(app, session.defaultSession);
  // Scope the credential to this exact listener. Loopback cookies are shared across
  // ports, including app previews. Never disclose the credential to renderer JS.
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [shell.url + '/api/*'] }, (details, done) => {
    const { frame, requestHeaders } = details;
    const target = new URL(details.url);
    if (target.origin === shell.url && isSessionPath(target.pathname) && frame && URL.parse(frame.top?.url ?? '')?.origin === shell.url &&
        (frame === frame.top || target.pathname.startsWith('/api/plugin-assets/'))) {
      Object.assign(requestHeaders, shell.sessionHeaders());
    }
    done({ requestHeaders });
  });
  readPreviews = shell.memoryPreviews;
  let closeBindings = () => {};
  const shutdown = createShutdownTracker({});
  /** @type {Parameters<typeof decideBeforeQuit>[0]['phase']} */
  let quitPhase = 'idle';
  try {
    const { open: openShellWindow, closeSpeech, ownerContents } = bindPreviewWindows(shell, {
      ownerPreload, isQuitting: () => quitPhase !== 'idle', shutdown,
    });
    closeBindings = closeSpeech;
    const closeMemory = bindMemoryHost({ ipcMain, origin: shell.url, paths: ownerPaths, ownerContents,
      readSnapshot: readMemorySnapshot, stopPhonePreview: shell.stopPhonePreview });
    closeBindings = () => { closeMemory(); closeSpeech(); };
    const closeSidebar = bindSidebarPreferencesHost({ ipcMain, origin: shell.url, paths: ownerPaths,
      ownerContents, userData: app.getPath('userData') });
    closeBindings = () => { closeSidebar(); closeMemory(); closeSpeech(); };
    const updates = desktopUpdates({ app, signedRelease, quitIdle: () => quitPhase === 'idle' });
    const closeUpdates = bindUpdateHost({ ipcMain, origin: shell.url, paths: ownerPaths, ownerContents, updates });
    closeBindings = () => { closeUpdates(); closeSidebar(); closeMemory(); closeSpeech(); };
    const window = openShellWindow();
    if (cdpURL) await confirmCdp(cdpURL, window.webContents.getOrCreateDevToolsTargetId());
    // Hidden capture windows also count as windows, so ask for the owner's window itself.
    app.on('activate', () => { if (quitPhase === 'idle' && !ownerContents()) openShellWindow(); });
    app.on('window-all-closed', () => app.quit());
    app.on('will-quit', updates.willQuit);
    app.on('before-quit', (event) => {
      const action = decideBeforeQuit({ phase: quitPhase, nothingToDrain: false });
      if (action === 'proceed') {
        if (updates.finalQuitHeldForUpdate()) event.preventDefault();
        return;
      }
      event.preventDefault();
      if (action === 'hold') return;
      quitPhase = 'draining';
      closeBindings();
      void shutdown.track({ promise: shell.close().catch((error) => console.error('Could not close Jenzi shell:', error)) });
      void shutdown.drain().then(() => {
        quitPhase = 'drained';
        app.quit();
      });
    });
    routeQuitSignals({
      processLike: { on: ({ signal, listener }) => process.on(signal, listener) },
      quit: () => app.quit(),
      forceExit: () => app.exit(1),
      deadlineMs: 15_000,
    });
    updates.start();
    // Printed last: whoever reads it may stop Jenzi at once, so the quit handlers must be in place.
    console.log(`Jenzi desktop is running at ${shell.url} (PID ${process.pid}, CDP ${cdpURL ?? 'off'})`);
  } catch (error) {
    closeBindings();
    await shell.close().catch((closing) => console.error('Could not close Jenzi shell:', closing));
    throw error;
  }
}

async function launchDesktop() {
  if (process.platform === 'darwin' && !app.isPackaged) {
    const executable = prepareDesktopBundle({ executable: process.execPath, version: process.versions.electron });
    // Become Jenzi.app in this same process, so no second Electron waits for it. The command keeps its
    // PID, terminal output, signals and exit code. This must stay before any await or child process.
    // Node types execve as optional; without it Jenzi still starts, under the stock Electron name.
    if (executable !== process.execPath) process.execve?.(executable, [executable, ...process.argv.slice(1)], process.env);
  }
  await startDesktop();
}

if (!process.defaultApp || process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void launchDesktop().catch((error) => {
  console.error(`Jenzi desktop failed to start: ${error instanceof Error ? error.message : error}`);
  const notice = startFailureNotice(error);
  if (notice) dialog.showErrorBox('Jenzi could not start', notice);
  app.exit(1);
});
