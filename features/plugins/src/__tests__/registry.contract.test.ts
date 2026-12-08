import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createSqlitePluginRegistry, createMemoryPluginRegistry } from '../index.ts';
import { runPluginRegistryContractTests } from '../testing/index.ts';

const harness = { describe, it, expect } as never;

runPluginRegistryContractTests(harness, 'memory double', async () => {
  const registry = createMemoryPluginRegistry();
  return { registry, reopen: async () => registry };
});

const dirs: string[] = [];
const connections: Array<() => void> = [];
afterAll(async () => {
  for (const close of connections) close();
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

runPluginRegistryContractTests(harness, 'Jini SQLite activation repo', async () => {
  const dataDir = await mkdtemp(join(process.env.JENZI_TEST_TMP ?? tmpdir(), 'jenzi-plugins-'));
  dirs.push(dataDir);
  const reopen = async () => {
    const registry = await createSqlitePluginRegistry({ dataDir });
    connections.push(registry.close);
    return registry;
  };
  return { registry: await reopen(), reopen };
});
