import { createAgentPluginsService, createAgentPluginTools, createJiniAgentPluginStore, type ProviderActivationPort } from '@jenzi/agent-plugins';
import { guidanceRoot, guidanceWorkspaceId, frontmatterField } from '../../agent-guidance.ts';

export { agentPluginCapabilities, agentPluginEffects, isAgentPluginTool } from '@jenzi/agent-plugins';

export async function bindAgentPlugins(dataDir: string, providers: ProviderActivationPort) {
  const store = await createJiniAgentPluginStore({ root: guidanceRoot(dataDir), workspaceId: guidanceWorkspaceId, productName: 'Jenzi',
    readSkillSummary: frontmatterField });
  const service = createAgentPluginsService({ store, providers });
  return { service, ...createAgentPluginTools(service, input => store.readSkill(input, providers)) };
}
