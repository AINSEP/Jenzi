import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { expect, test, vi } from 'vitest';
import { closeVite } from '../server/close-vite.mjs';

test('closing does not wait for ever on an optimizer that never goes idle', async () => {
  const lines: string[] = [];
  let closed = false;
  const server = {
    environments: { client: { depsOptimizer: { scanProcessing: new Promise<void>(() => {}) } } },
    close: async () => { closed = true; },
    watcher: { close: async () => {} },
  };
  await closeVite(server as unknown as Parameters<typeof closeVite>[0], { idleLimitMs: 20, log: line => lines.push(line) });
  expect(closed).toBe(true);
  expect(lines).toEqual([expect.stringContaining('client')]);
});

test('a file still loading while Vite closes does not leave its watcher open', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'jenzi-close-vite-')));
  const root = join(dir, 'root');
  // Vite watches a file outside its root one by one, when it loads it.
  const outside = join(dir, 'outside.js');
  await mkdir(root);
  await writeFile(outside, 'export const late = true;');
  const loading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const server = await createServer({
    root, configFile: false, logLevel: 'silent', cacheDir: join(dir, '.vite'),
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, ws: false, fs: { allow: [dir] } },
    plugins: [{ name: 'hold-load', enforce: 'post', async load(id) {
      if (id !== outside) return;
      loading.resolve();
      await release.promise;
    } }],
  });
  const watcher = server.watcher as typeof server.watcher & { closed: boolean };
  const add = vi.spyOn(watcher, 'add');
  try {
    const request = server.transformRequest(`/@fs${outside}`).catch(() => {});
    await loading.promise;
    const closing = closeVite(server);
    await vi.waitFor(() => expect(watcher.closed).toBe(true));
    release.resolve();
    await Promise.all([request, closing]);
    expect(add).toHaveBeenCalledWith(outside);
    expect(watcher.closed).toBe(true);
  } finally {
    release.resolve();
    await server.close();
    await watcher.close();
    await rm(dir, { recursive: true, force: true });
  }
});
