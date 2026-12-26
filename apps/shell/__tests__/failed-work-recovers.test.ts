import type { IncomingMessage, ServerResponse } from 'node:http';
import { expect, it, vi } from 'vitest';
import { ainsepRun } from '../server/ainsep-tools.ts';
import { discoverAinsep } from '../server/ainsep-discovery.mjs';
import { closeVite } from '../server/close-vite.mjs';
import { bindShipping } from '../server/composition/slices/shipping.ts';
import { watchWorkspaceEvents } from '../server/workspace-events.ts';

vi.mock('../server/ainsep-discovery.mjs', () => ({ ainsepInstall: 'Install AINSEP.', discoverAinsep: vi.fn(async () => undefined) }));
vi.mock('@jenzi/shipping/server', async importOriginal => ({
  ...await importOriginal<object>(),
  createShippingOperations: () => ({ takeDownload: () => ({ ok: true, plan: { archive: { name: 'app.zip', size: 1,
    stream: () => new ReadableStream({ start: controller => controller.error(new Error('disk read failed')) }) } } }) }),
}));

it('looks for the browser companion again after a failed connection', async () => {
  const run = ainsepRun([{ id: 'ainsep.browser_open', description: 'Open', inputSchema: { type: 'object' }, readOnly: true }] as never, () => {});
  const call = () => run.call('ainsep.browser_open', {}, true, new AbortController().signal);
  await expect(call()).rejects.toThrow('Install AINSEP.');
  await expect(call()).rejects.toThrow('Install AINSEP.');
  expect(discoverAinsep).toHaveBeenCalledTimes(2);
  await run.close();
});

it('still closes Vite when its dependency scan fails', async () => {
  const lines: string[] = [];
  const closed: string[] = [];
  const scan = Promise.reject(new Error('scan failed'));
  scan.catch(() => {});
  await closeVite({
    environments: { client: { depsOptimizer: { scanProcessing: scan } } },
    close: async () => { closed.push('server'); },
    watcher: { close: async () => { closed.push('watcher'); } },
  } as never, { log: line => lines.push(line) });
  expect(closed).toEqual(['server', 'watcher']);
  expect(lines).toEqual([expect.stringContaining('scan failed')]);
});

it('releases every workspace watcher and the stream when one release throws', async () => {
  const released: string[] = [];
  const controller = new AbortController();
  const subscription = (key: string) => ({ key, id: key, windowId: key, topic: 'published' as const });
  const watching = watchWorkspaceEvents([subscription('00000000-0000-4000-8000-000000000001'), subscription('00000000-0000-4000-8000-000000000002')],
    controller.signal, item => () => {
      released.push(item.key);
      if (released.length === 1) throw new Error('release failed');
    }, () => ({ send() {}, close: async () => { released.push('stream'); } }));
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await watching.catch(() => {});
  expect(released).toHaveLength(3);
});

it('ends a source download whose read fails without leaving a rejected task behind', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const slice = bindShipping({ origin: 'http://127.0.0.1:1', ownerId: 'owner', reporter: { record: vi.fn() } as never, secrets: {} as never,
    appBackend: { status: async () => ({ state: 'disabled' }) } as never,
    projects: { summary: async () => ({ platform: 'react' }), location: () => '', readShippingSource: vi.fn() } as never });
  const destroy = vi.fn();
  await expect(slice.download(
    { method: 'GET', headers: { host: '127.0.0.1:1', 'sec-fetch-site': 'same-origin' } } as unknown as IncomingMessage,
    { setHeader() {}, writeHead() {}, write() {}, end() {}, destroy, destroyed: false } as unknown as ServerResponse,
    `/api/ship/${id}/download/${id}`)).resolves.toBeUndefined();
  expect(destroy).toHaveBeenCalled();
});
