import { createAgentPluginsService, createAgentPluginTools, createJiniAgentPluginStore, type ProviderActivationPort, type PluginMcpRoster } from '@jenzi/agent-plugins';
import { guidanceRoot, guidanceWorkspaceId, frontmatterField } from '../../agent-guidance.ts';

export { agentPluginCapabilities, agentPluginEffects, isAgentPluginTool } from '@jenzi/agent-plugins';

export async function bindAgentPlugins(dataDir: string, providers: ProviderActivationPort, mcpRoster: PluginMcpRoster) {
  const store = await createJiniAgentPluginStore({ root: guidanceRoot(dataDir), workspaceId: guidanceWorkspaceId, productName: 'Jenzi',
    readSkillSummary: frontmatterField, mcpRoster });
  const service = createAgentPluginsService({ store, providers });
  return { service, isEnabled: store.isEnabled, refreshMcp: store.refreshMcp, ...createAgentPluginTools(service, input => store.readSkill(input), input => store.readFile(input)) };
}
