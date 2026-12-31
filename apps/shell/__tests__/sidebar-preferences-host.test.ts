import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { bindSidebarPreferencesHost } from '../composition/desktop/sidebar-preferences-host.ts';
import { sidebarPreferencesRead, sidebarPreferencesSave } from '../composition/desktop/sidebar-preferences-channels.ts';

let userData: string;
beforeEach(async () => { userData = await mkdtemp(join(tmpdir(), 'jenzi-sidebar-host-')); });
afterEach(async () => { await rm(userData, { recursive: true, force: true }); });

function ownerWindow() {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const frame = { url: 'http://127.0.0.1:5400/' };
  const contents = { isDestroyed: () => false, mainFrame: frame };
  bindSidebarPreferencesHost({
    ipcMain: {
      handle: (channel: string, handler: never) => { handlers.set(channel, handler); },
      removeHandler: (channel: string) => { handlers.delete(channel); },
    },
    userData, origin: 'http://127.0.0.1:5400', paths: ['/'], ownerContents: () => contents as never,
  });
  const invoke = async (channel: string, ...args: unknown[]) =>
    handlers.get(channel)!({ sender: contents, senderFrame: frame }, ...args);
  return {
    read: () => invoke(sidebarPreferencesRead),
    save: (revision: number, hiddenItemIds: string[]) =>
      invoke(sidebarPreferencesSave, revision, { order: { version: 1, groups: [] }, hiddenItemIds }),
  };
}

it('refuses a save made from an older revision and keeps the newer one', async () => {
  const host = ownerWindow();
  await host.save(0, ['settings']);
  await host.save(1, ['trash']);

  await expect(host.save(1, ['apps'])).rejects.toThrow('Could not save sidebar preferences.');
  expect(await host.read()).toMatchObject({ revision: 2, prefs: { hiddenItemIds: ['trash'] } });
});

it('preserves a damaged profile for recovery instead of saving defaults over it', async () => {
  const file = join(userData, 'sidebar-preferences.json');
  await writeFile(file, '{"version":1,');
  const host = ownerWindow();
  await expect(host.read()).rejects.toThrow('Could not load sidebar preferences.');
  await expect(host.save(0, [])).rejects.toThrow('Could not save sidebar preferences.');
  expect(await readFile(file, 'utf8')).toBe('{"version":1,');
});
