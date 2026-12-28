import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

const network = vi.hoisted(() => ({ policy: undefined as { maxResponseBytes: number; maxDecompressedBytes: number } | undefined }));
vi.mock('@jini-ai/platform/http/guarded', async actual => {
  const real = await actual<typeof import('@jini-ai/platform/http/guarded')>();
  return { ...real, createHttpClient: (input: Parameters<typeof real.createHttpClient>[0]) => {
    network.policy = input.policy;
    return real.createHttpClient(input);
  } };
});

const { pluginArchiveNetwork } = await import('../src/archive-network.ts');
const { createJiniAgentPluginStore } = await import('../src/jini-store.ts');

it('downloads a plugin as large as the ZIP Jini installs', () => {
  pluginArchiveNetwork();
  expect(network.policy).toMatchObject({ maxResponseBytes: 32 * 1024 * 1024, maxDecompressedBytes: 32 * 1024 * 1024 });
});

it('installs a plugin folder with over 1,000 files, a file over 1.21 MB and over 7.2 MB in all', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plugin-limits-'));
  const source = join(dir, 'source');
  const deep = join(source, 'assets', ...Array<string>(20).fill('d'));
  await mkdir(deep, { recursive: true });
  await writeFile(join(source, 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.1.0/plugin.schema.json', name: 'big-plugin', version: '1.0.0', description: 'Big.' }));
  await Promise.all(Array.from({ length: 1001 }, (_, n) => writeFile(join(source, 'assets', n + '.txt'), 'x')));
  await Promise.all(Array.from({ length: 6 }, (_, n) => writeFile(join(deep, n + '.bin'), Buffer.alloc(1_300_000, n))));
  const store = await createJiniAgentPluginStore({ root: join(dir, 'store'), workspaceId: 'limits', productName: 'Jenzi' });
  await store.installFolder(source);
  const [row] = await store.list();
  expect(row?.pluginId).toBe('big-plugin');
  expect(row?.files.length).toBeGreaterThan(1000);
}, 60_000);
