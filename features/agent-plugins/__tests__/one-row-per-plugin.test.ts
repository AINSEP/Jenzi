import { expect, it } from 'vitest';
import { createAgentPluginsService } from '../src/service.ts';
import type { AgentPluginRow, AgentPluginStore } from '../src/types.ts';

const row = (pluginId: string, version: string, origin: AgentPluginRow['origin'], digest: string): AgentPluginRow => ({
  pluginId, displayName: pluginId, version, description: null, keywords: [], skills: [], mcpServerIds: [], enabled: true,
  origin, archiveDigest: digest, files: [],
});

// The store keeps every installed copy; a stale owner-installed copy and an older bundled one sit beside the current.
const rows = [
  row('how-jenzi-works', '1.4.0', 'operator-installed', 'a'), row('how-jenzi-works', '1.4.0', 'operator-installed', 'b'),
  row('how-jenzi-works', '1.10.0', 'bundled', 'c'), row('ui-ux-design', '0.7.1', 'operator-installed', 'd'),
  row('ui-ux-design', '0.7.2', 'bundled', 'e'), row('software-engineering', '0.3.0', 'bundled', 'f'),
  row('software-engineering', '0.4.0', 'bundled', 'g'), row('react', '0.1.1', 'bundled', 'h'),
];
const store = { list: async () => rows } as unknown as AgentPluginStore;
const service = createAgentPluginsService({ store, providers: { isEnabled: async () => false, setEnabled: async () => {}, faceOf: async () => undefined } });

it('lists each agent plugin once, the bundled and newest copy', async () => {
  const listed = await service.list();
  expect(listed.map(({ pluginId, version }) => [pluginId, version])).toEqual([
    ['how-jenzi-works', '1.10.0'], ['react', '0.1.1'], ['software-engineering', '0.4.0'], ['ui-ux-design', '0.7.2'],
  ]);
});

it('prefers the newest version when no copy is bundled', async () => {
  const owned = createAgentPluginsService({ providers: { isEnabled: async () => false, setEnabled: async () => {}, faceOf: async () => undefined },
    store: { list: async () => [row('x', '1.9.0', 'operator-installed', '1'), row('x', '1.10.0', 'operator-installed', '2')] } as unknown as AgentPluginStore });
  expect((await owned.list()).map(item => item.version)).toEqual(['1.10.0']);
});
