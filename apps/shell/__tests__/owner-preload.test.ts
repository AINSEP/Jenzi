import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { bundleOwnerPreload } from '../composition/desktop/owner-preload.mjs';
import { pagePaths } from '../src/shared/shell-pages';

test('the bundled desktop preload restores saved sidebar choices and can stop a phone preview', async ({ onTestFinished }) => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const origin = 'http://127.0.0.1:5410';
  const preloadPath = fileURLToPath(new URL('../preview-preload.cjs', import.meta.url));
  const file = await bundleOwnerPreload({ userData: dir, origin, preloadPath, ownerPaths: Object.values(pagePaths) });
  const prefs = { hiddenItemIds: ['trash'], order: { version: 1, groups: [] } };
  const invoke = vi.fn(async (channel: string) => {
    if (channel === 'jenzi:sidebar-preferences:read') return { revision: 2, prefs };
    return undefined;
  });
  const exposed = new Map();
  const contextBridge = { exposeInMainWorld: (name: string, value: unknown) => exposed.set(name, value) };
  runInNewContext(await readFile(file, 'utf8'), {
    URL, location: new URL(pagePaths.settings, origin), process: { isMainFrame: true },
    require: () => ({ contextBridge, ipcRenderer: { invoke } }),
  });
  const sidebar = exposed.get('jenziSidebarPreferences');
  expect(await sidebar.read()).toEqual({ revision: 2, prefs });
  await sidebar.save(2, prefs);
  expect(invoke).toHaveBeenCalledWith('jenzi:sidebar-preferences:save', 2, prefs);
  await exposed.get('jenziMemory').stopPhonePreview('notes');
  expect(invoke).toHaveBeenCalledWith('jenzi:memory:stop-phone', 'notes');
  expect(exposed.get('jenziVoice')).toBeDefined();
});
