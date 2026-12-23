import { expect, it } from 'vitest';
import { createAgentPluginTools } from '../src/tools.ts';
import type { AgentPluginRow, AgentPluginsService } from '../src/types.ts';

it('says whether enable really switched the plugin from off to on', async () => {
  const row: AgentPluginRow = { pluginId: 'design', displayName: 'Design', version: '1.0.0', description: null, keywords: [],
    skills: [], mcpServerIds: [], enabled: false, origin: 'operator-installed', archiveDigest: 'a', files: [] };
  const service = { list: async () => [{ ...row }], setEnabled: async (_id: string, enabled: boolean) => { row.enabled = enabled; } };
  const unused = async () => { throw new Error('unused'); };
  const tools = createAgentPluginTools(service as unknown as AgentPluginsService, unused, unused);
  expect(await tools.dispatch('agent_plugins.enable', { id: 'design' })).toMatchObject({ name: 'Design', changed: true });
  expect(await tools.dispatch('agent_plugins.enable', { id: 'design' })).toMatchObject({ changed: false });
});
