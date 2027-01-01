import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { startFailureNotice } from '../desktop-brand.mjs';

const quit = vi.fn();
const app = Object.assign(new EventEmitter(), {
  quit, isPackaged: true, whenReady: async () => {}, getPath: tmpdir, setPath: vi.fn(), setName: vi.fn(),
  commandLine: { removeSwitch: vi.fn() },
});
const flushStorageData = vi.fn();
const open = vi.fn((_options: unknown) => Object.assign(new EventEmitter(), { isDestroyed: () => false, webContents: {} }));
const close = vi.fn(async () => {});
const listen = vi.fn(async () => {});
const release = vi.fn(async () => {});
const createApi = vi.fn(async () => ({
  speechPort: { transcribe: vi.fn() }, recordStartup: vi.fn(), startHistoryCompaction: vi.fn(), close, drainPreviewReplies: async () => {},
}));

vi.mock('electron', () => ({
  app, crashReporter: { start: vi.fn() }, ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  session: { defaultSession: { flushStorageData, webRequest: { onBeforeSendHeaders: vi.fn() },
    setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() } },
}));
vi.mock('../server/api.ts', () => ({ createApi }));
vi.mock('vite', () => ({ createServer: async () => ({
  environments: {}, listen, close: release, watcher: { close: vi.fn() },
}) }));
vi.mock('../composition/desktop/owner-preload.mjs', () => ({ bundleOwnerPreload: async () => 'owner.cjs' }));
vi.mock('../composition/desktop/memory-sampler.ts', () => ({ bindDesktopMemory: vi.fn() }));
vi.mock('@jini-ai/desktop-host/electron/windows', () => ({ createAppWindow: (options: unknown) => open(options), applyDockIcon: vi.fn() }));
vi.mock('@jini-ai/desktop-host/shutdown', async original => ({
  ...await original<object>(), routeQuitSignals: vi.fn(),
}));

let start: typeof import('../desktop.mjs').startDesktop;
beforeEach(async () => {
  vi.stubEnv('JENZI_CDP_PORT', 'off');
  vi.stubEnv('JENZI_PORT', '5410');
  vi.stubEnv('JENZI_PORT_RANGE', '5410-5419');
  vi.stubGlobal('process', Object.assign(Object.create(process), { defaultApp: true }));
  start = (await import('../desktop.mjs')).startDesktop;
});
afterEach(() => {
  app.removeAllListeners();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('startup opens one owner and activation replaces only a closed window', async () => {
  await start();
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ url: 'http://127.0.0.1:5410', preloadPath: 'owner.cjs' }));
  app.emit('activate');
  expect(open).toHaveBeenCalledTimes(1);
  open.mock.results[0].value.emit('closed');
  app.emit('activate');
  expect(open).toHaveBeenCalledTimes(2);
  expect(open.mock.calls[1]).toEqual([expect.objectContaining({ preloadPath: 'owner.cjs' })]);
});

test('quit waits for pending saves once and flushes the last window preferences', async () => {
  const saving = Promise.withResolvers<void>();
  close.mockReturnValueOnce(saving.promise);
  await start();
  const preventDefault = vi.fn();
  app.emit('before-quit', { preventDefault });
  app.emit('before-quit', { preventDefault });
  expect(preventDefault).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledTimes(1);
  expect(quit).not.toHaveBeenCalled();
  saving.resolve();
  await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
  expect(release).toHaveBeenCalledOnce();
  app.emit('before-quit', { preventDefault });
  expect(preventDefault).toHaveBeenCalledTimes(2);
  app.emit('will-quit');
  expect(flushStorageData).toHaveBeenCalledOnce();
});

test.each([new Error('Port 5410 is already in use'), Object.assign(new Error('busy'), { code: 'EADDRINUSE' })])(
  'a second launch on an occupied port explains recovery and releases its own resources (%s)', async error => {
    listen.mockRejectedValueOnce(error);
    const failure = await start().catch(reason => reason);
    expect(startFailureNotice(failure)).toMatch(/second copy[\s\S]*5410[\s\S]*JENZI_PORT/);
    expect(open).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });

test('a failed profile migration stops startup before serving an empty workspace', async () => {
  createApi.mockRejectedValueOnce(new Error('History migration failed'));
  await expect(start()).rejects.toThrow('History migration failed');
  expect(listen).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

test('preload forwards the selected app, stops closed notifications and resolves dropped files', async () => {
  const exposed = new Map();
  const invoke = vi.fn(async () => 'opened');
  const ipcRenderer = Object.assign(new EventEmitter(), { invoke });
  const contextBridge = { exposeInMainWorld: (name: string, value: unknown) => exposed.set(name, value) };
  const webUtils = { getPathForFile: (file: File) => file.name };
  runInNewContext(readFileSync(new URL('../preview-preload.cjs', import.meta.url), 'utf8'), {
    require: () => ({ contextBridge, ipcRenderer, webUtils }),
  });
  const preview = exposed.get('jenziPreview');
  expect(await preview.open('notes')).toBe('opened');
  expect(invoke).toHaveBeenCalledWith('jenzi:preview:open', 'notes');
  const closed = vi.fn();
  const unsubscribe = preview.onClosed(closed);
  ipcRenderer.emit('jenzi:preview:closed', {}, 'notes');
  unsubscribe();
  ipcRenderer.emit('jenzi:preview:closed', {}, 'other');
  expect(closed.mock.calls).toEqual([['notes']]);
  expect(exposed.get('jenziFiles').getPathForFile(new File([], 'draft.txt'))).toBe('draft.txt');
});
