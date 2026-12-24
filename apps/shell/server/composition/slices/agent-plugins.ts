import { createAgentPluginsService, createAgentPluginTools, createJiniAgentPluginStore, type ProviderActivationPort, type PluginMcpRoster } from '@jenzi/agent-plugins';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { guidanceRoot, guidanceWorkspaceId, frontmatterField } from '../../agent-guidance.ts';

export { agentPluginCapabilities, agentPluginEffects, isAgentPluginTool, type AgentPluginToolId } from '@jenzi/agent-plugins';

export async function bindAgentPlugins(dataDir: string, providers: ProviderActivationPort, mcpRoster: PluginMcpRoster,
  reporter?: Pick<ErrorReporter, 'record'>, trackClient?: Parameters<typeof createJiniAgentPluginStore>[0]['trackClient']) {
  const store = await createJiniAgentPluginStore({ root: guidanceRoot(dataDir), workspaceId: guidanceWorkspaceId, productName: 'Jenzi',
    readSkillSummary: frontmatterField, mcpRoster, reporter,
    faceOf: providers.faceOf, trackClient });
  const service = createAgentPluginsService({ store, providers });
  return { service, isEnabled: store.isEnabled, refreshMcp: store.refreshMcp,
    readScopeDisabledPlugins: store.readScopeDisabledPlugins,
    ...createAgentPluginTools(service, input => store.readSkill(input), input => store.readFile(input), store) };
}
