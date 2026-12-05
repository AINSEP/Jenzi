import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { createAppWindow } from '@jini-ai/desktop-host/electron/windows';
import { installAppWindowNavigationPolicy } from '@jini-ai/desktop-host/electron/navigation-policy';
import { startShell } from './server/start.mjs';

app.setName('Jenzi');
if (process.env.JENZI_ELECTRON_PROFILE) app.setPath('userData', process.env.JENZI_ELECTRON_PROFILE);
// Electron's ESM entry must finish evaluating before `ready` fires, so a top-level
// `await app.whenReady()` deadlocks (verified on Electron 43.8.13). Start inside then().
app.whenReady().then(async () => {
const shell = await startShell({ defaultDataDir: join(app.getPath('userData'), 'workspace') });

function openWindow() {
  createAppWindow({ url: shell.url, title: 'Jenzi', preloadPath: '', ports: {
    createBrowserWindow({ webPreferences: { preload: _preload, ...webPreferences }, ...options }) {
      return new BrowserWindow({ ...options, width: 1440, height: 900, useContentSize: true, webPreferences });
    },
    installNavigationPolicy({ contents, appOrigin }) {
      installAppWindowNavigationPolicy({ contents, appOrigin, openExternal() {} });
    },
  } });
}

openWindow();
console.log(`Jenzi desktop is running at ${shell.url} (PID ${process.pid})`);
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) openWindow(); });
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
