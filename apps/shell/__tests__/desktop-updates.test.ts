import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import { expect, onTestFinished, test, vi } from 'vitest';
import { bindUpdateHost, desktopUpdates } from '../composition/desktop/updates.ts';
import { updateCheckChannel, updateStateChannel } from '../composition/desktop/update-channels.ts';

function desktop(isPackaged = true, signed = true) {
  const directory = mkdtempSync(join(tmpdir(), 'jenzi-updates-'));
  const native = Object.assign(new EventEmitter(), {
    autoDownload: false, autoInstallOnAppQuit: false, autoRunAppAfterInstall: false,
    checkForUpdates: vi.fn(async () => ({ isUpdateAvailable: false, updateInfo: { version: '1.0.0' } })),
    quitAndInstall: vi.fn(),
  });
  const loadNativeUpdater = vi.fn(async () => native);
  const updates = desktopUpdates({
    app: { isPackaged, getVersion: () => '1.0.0', getPath: () => directory, quit: vi.fn() },
    signedRelease: { signed, loadNativeUpdater }, quitIdle: () => true,
  });
  onTestFinished(() => {
    updates.willQuit();
    rmSync(directory, { recursive: true, force: true });
  });
  updates.start();
  return { updates, native, loadNativeUpdater };
}

test('a signed package starts the controller and reports its downloaded version', async () => {
  const { updates, native } = desktop();
  expect(updates.getState()).toEqual({ reason: null, readyVersion: null });
  await vi.waitFor(() => expect(native.autoDownload).toBe(true));
  native.emit('update-downloaded', { version: '1.1.0' });
  await vi.waitFor(() => expect(updates.getState().readyVersion).toBe('1.1.0'));
  expect(await updates.checkNow()).toEqual({ kind: 'ready', version: '1.1.0' });
  expect(native.checkForUpdates).not.toHaveBeenCalled();
});

test.each([
  { build: 'source', packaged: false, signed: true },
  { build: 'unsigned installer', packaged: true, signed: false },
])('$build never loads a native updater, including on check and quit', async ({ packaged, signed }) => {
  const { updates, native, loadNativeUpdater } = desktop(packaged, signed);
  const reason = 'not supported in this build';
  expect(updates.getState()).toEqual({ reason, readyVersion: null });
  expect(await updates.checkNow()).toEqual({ kind: 'unavailable', reason });
  expect(updates.finalQuitHeldForUpdate()).toBe(false);
  expect(loadNativeUpdater).not.toHaveBeenCalled();
  expect(native.autoDownload).toBe(false);
  expect(native.autoInstallOnAppQuit).toBe(false);
  expect(native.checkForUpdates).not.toHaveBeenCalled();
  expect(native.quitAndInstall).not.toHaveBeenCalled();
});

test('the owner can read state and concurrent manual checks share one native call', async () => {
  const { updates, native } = desktop();
  const origin = 'https://shell.invalid';
  const senderFrame = { url: origin + '/' };
  const sender = { mainFrame: senderFrame, isDestroyed: () => false } as WebContents;
  const event = { senderFrame, sender } as IpcMainInvokeEvent;
  const handlers = new Map<string, Parameters<IpcMain['handle']>[1]>();
  const close = bindUpdateHost({
    updates, origin, paths: ['/'], ownerContents: () => sender,
    ipcMain: {
      handle: (name, handler) => { handlers.set(name, handler); },
      removeHandler: name => { handlers.delete(name); },
    },
  });
  const check = handlers.get(updateCheckChannel)!;
  expect(handlers.get(updateStateChannel)!(event)).toEqual({ reason: null, readyVersion: null });
  expect(() => check({ ...event, senderFrame: null })).toThrow('Invalid update request.');
  const result = { kind: 'up-to-date', version: '1.0.0' };
  expect(await Promise.all([check(event), check(event)])).toEqual([result, result]);
  expect(native.checkForUpdates).toHaveBeenCalledTimes(1);
  close();
  expect(handlers.size).toBe(0);
});

test('a failed check returns Jini’s error outcome and a retry can succeed', async () => {
  const { updates, native } = desktop();
  native.checkForUpdates.mockRejectedValueOnce(new Error('Offline'));
  expect(await updates.checkNow()).toEqual({ kind: 'error' });
  expect(await updates.checkNow()).toEqual({ kind: 'up-to-date', version: '1.0.0' });
  expect(native.checkForUpdates).toHaveBeenCalledTimes(2);
});
