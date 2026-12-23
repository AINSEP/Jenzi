import type { AgentPluginsService, ProviderActivationPort } from '@jenzi/agent-plugins';
import type { PluginsService } from '@jenzi/plugins';

export function providerActivations(plugins: PluginsService): ProviderActivationPort {
  return { isEnabled: async id => plugins.isEnabled(id),
    setEnabled: async (id, enabled) => { await (enabled ? plugins.enable(id) : plugins.disable(id)); },
    faceOf: async id => (await plugins.list()).find(plugin => plugin.id === id)?.agentPlugin };
}

export async function followPluginActivation(plugins: PluginsService, agentPlugins: AgentPluginsService) {
  const sync = async () => {
    try { await agentPlugins.syncLinked(); }
    catch (error) { console.warn('[Jenzi] Could not mirror linked Agent plugin activation.', error instanceof Error ? error.name : 'Unknown error'); }
  };
  plugins.onActivationChange(sync);
  await sync();
  return { isLinked: (id: string) => agentPlugins.isLinked(id) };
}
