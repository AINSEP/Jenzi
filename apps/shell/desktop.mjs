import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppWindow } from '@jini-ai/desktop-host/electron/windows';
import { installAppWindowNavigationPolicy } from '@jini-ai/desktop-host/electron/navigation-policy';
import { startShell } from './server/start.mjs';
import { appIdPattern } from './src/shared/contracts.ts';
import { livePreviewPath, livePreviewRoute } from './src/shared/paths.ts';

const preloadPath = fileURLToPath(new URL('./preview-preload.cjs', import.meta.url));

/** Use the same window factory and navigation boundary for the shell and its preview. */
/** @param {{url: string, title: string, width?: number, height?: number, minWidth?: number, minHeight?: number}} options */
function openWindow({ url, title, width = 1440, height = 900, minWidth = 1024, minHeight = 700 }) {
  return createAppWindow({ url, title, preloadPath, ports: {
    createBrowserWindow({ webPreferences, ...options }) {
      return new BrowserWindow({ ...options, width, height, minWidth, minHeight, useContentSize: true, webPreferences });
    },
    installNavigationPolicy({ contents, appOrigin }) {
      installAppWindowNavigationPolicy({ contents, appOrigin, openExternal() {} });
    },
  } });
}

/** Bind native preview actions to the main frame of the current shell or its own pop-out. */
/** @param {Awaited<ReturnType<typeof startShell>>} shell */
function bindPreviewWindows(shell) {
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
    const window = openWindow({ ...size, url: shell.url + livePreviewPath(appId), title: `${app.name} — Preview` });
    const entry = { window, appId };
    preview = entry;
    previous?.window.close();
    window.once('closed', () => {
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
  ipcMain.handle('jenzi:preview:return', (event) => {
    if (!isSender(event, preview?.window, (path) => path === livePreviewRoute)) throw new Error('Invalid preview request.');
    preview?.window.close();
  });

  return () => {
    const window = openWindow({ url: shell.url, title: 'Jenzi' });
    owner = window;
    window.once('closed', () => {
      owner = undefined;
      preview?.window.close();
    });
  };
}

app.setName('Jenzi');
if (process.env.JENZI_ELECTRON_PROFILE) app.setPath('userData', process.env.JENZI_ELECTRON_PROFILE);
// Electron's ESM entry must finish evaluating before `ready` fires, so a top-level
// `await app.whenReady()` deadlocks (verified on Electron 43.8.13). Start inside then().
app.whenReady().then(async () => {
  const shell = await startShell({
    defaultDataDir: join(app.getPath('userData'), 'workspace'),
    folderPicker: { available: true, async pick() {
      const owner = BrowserWindow.getAllWindows().find((window) => URL.parse(window.webContents.getURL())?.pathname !== livePreviewRoute);
      const options = /** @type {import('electron').OpenDialogOptions} */ ({ title: 'Choose a folder', properties: ['openDirectory'] });
      const result = await (owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options));
      return result.canceled ? null : result.filePaths[0] ?? null;
    } },
  });
  const openShellWindow = bindPreviewWindows(shell);
  openShellWindow();
  console.log(`Jenzi desktop is running at ${shell.url} (PID ${process.pid})`);
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) openShellWindow(); });
  app.on('window-all-closed', () => app.quit());
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => app.quit());
  app.once('before-quit', (event) => {
    event.preventDefault();
    void shell.close().finally(() => app.quit());
  });
}).catch((error) => {
  console.error('Jenzi desktop failed to start:', error);
  app.exit(1);
});
