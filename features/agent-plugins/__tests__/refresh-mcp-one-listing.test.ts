import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createJiniAgentPluginStore } from '../src/jini-store.ts';
import { pluginFiles } from '../src/testing/contract.ts';
import { writeFolder } from '../src/testing/memory-harness.ts';

const listings = vi.hoisted(() => vi.fn());
vi.mock('@jini-ai/agent-plugins/lifecycle', async importOriginal => {
  const actual = await importOriginal<typeof import('@jini-ai/agent-plugins/lifecycle')>();
  return { ...actual, createAgentPluginLifecycle: (...args: Parameters<typeof actual.createAgentPluginLifecycle>) => {
    const lifecycle = actual.createAgentPluginLifecycle(...args);
    return { ...lifecycle, listInstalledPlugins: (input: Parameters<typeof lifecycle.listInstalledPlugins>[0]) => {
      listings();
      return lifecycle.listInstalledPlugins(input);
    } };
  } };
});

it('lists the installed plugins once in one refreshMcp pass over several plugins', async () => {
  const scratch = await mkdtemp(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'agent-plugins-once-'));
  const names = ['alpha', 'beta', 'gamma'];
  const bundled = await Promise.all(names.map(async name => ({ sourceDir: await writeFolder(join(scratch, name), pluginFiles(name)) })));
  const provisioned: string[] = [];
  const store = await createJiniAgentPluginStore({ root: join(scratch, 'data'), workspaceId: 'test-workspace', productName: 'Jenzi', bundled,
    mcpRoster: { async provision(pluginId) { provisioned.push(pluginId); }, async refresh() {} } });
  listings.mockClear();
  await store.refreshMcp();
  expect(provisioned.sort()).toEqual(names);
  expect(listings).toHaveBeenCalledTimes(1);
});
