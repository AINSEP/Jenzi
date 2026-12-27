// Runs the real desktop entry against a stand-in for Electron, so reopening is checked without a display.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';

test('reopening Jenzi after its window closed during a hidden capture shows the window again', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'jenzi-reopen-'));
  t.after(() => rm(userData, { recursive: true, force: true }));
  const windows = [];
  class BrowserWindow extends EventEmitter {
    static getAllWindows() { return windows.filter(window => !window.isDestroyed()); }
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, getURL: () => this.url });
    destroyed = false;
    constructor(options) { super(); this.title = options?.title; windows.push(this); }
    isDestroyed() { return this.destroyed; }
    close() { this.destroyed = true; this.emit('closed'); }
    loadURL(url) { this.url = url; return Promise.resolve(); }
    focus() {}
    show() {}
  }
  const app = Object.assign(new EventEmitter(), {
    setName() {}, setPath() {}, getPath: () => userData, whenReady: async () => {}, quit() {}, exit() {},
    getAppMetrics: () => [], commandLine: { getSwitchValue: () => '', removeSwitch() {}, appendSwitch() {} },
  });
  const ipc = { handle() {}, removeHandler() {}, on() {} };
  mock.module('electron', { namedExports: { app, BrowserWindow, ipcMain: ipc, ipcRenderer: ipc, contextBridge: {}, dialog: {}, shell: {},
    session: { defaultSession: { webRequest: { onBeforeSendHeaders() {} }, setPermissionCheckHandler() {}, setPermissionRequestHandler() {} } } } });
  mock.module(new URL('../server/start.mjs', import.meta.url).href, { namedExports: {
    startupPhase: (_name, run) => run(),
    startShell: async () => ({ url: 'http://127.0.0.1:5478', recordDesktopCrash() {}, memoryPreviews: () => ({ sharedAppIds: [], owned: [] }),
      sessionHeaders: () => ({}), speechPort: { transcribe: async () => '' }, close: async () => {} }),
  } });
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'].map(signal => [signal, process.listeners(signal)]);
  t.after(() => {
    for (const [signal, before] of signals) for (const listener of process.listeners(signal)) if (!before.includes(listener)) process.off(signal, listener);
  });
  // Electron's own test-runner flag: importing the entry must not also launch it.
  process.defaultApp = true;
  t.after(() => { delete process.defaultApp; });
  const { startDesktop } = await import('../desktop.mjs');
  await startDesktop();
  const visible = () => BrowserWindow.getAllWindows().filter(window => window.title === 'Jenzi');
  assert.equal(visible().length, 1);
  const capture = new BrowserWindow({ show: false });
  visible()[0].close();
  app.emit('activate');
  assert.equal(visible().length, 1, 'A hidden capture window must not stand in for the Jenzi window');
  app.emit('activate');
  assert.equal(visible().length, 1, 'An open window is not opened twice');
  capture.close();
});
