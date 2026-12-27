import { PluginError } from '@jenzi/plugins';
import { AgentPluginError, type PluginMcpRoster } from '@jenzi/agent-plugins';
import { integrationsWorkspaceId, McpEndpointUnavailable, mcpSignInPath, openIntegrationsStore } from '@jenzi/integrations';
import { attachInstalledSkills } from './installed-extension-tools.ts';
import { bindIntegrations } from './slices/integrations.ts';
import type { ShellObservability } from './observability.ts';
import { timedClients } from './call-timings.ts';

export function describePluginRefusal(error: unknown) {
  if (error instanceof PluginError || error instanceof AgentPluginError) {
    return { error: error.message, code: error.code };
  }
}

export function bindLocalIntegrations({ dataDir, origin, ownerId, observability, skills, guidance, testOrigin, signInLink, isPluginEnabled, scopeActivations }: {
  dataDir: string; origin: string; ownerId: string; observability: ShellObservability;
  skills: Parameters<typeof attachInstalledSkills>[0]; guidance?: Parameters<typeof attachInstalledSkills>[4]; testOrigin?: string; signInLink: (url: string) => string;
  isPluginEnabled: NonNullable<Parameters<typeof attachInstalledSkills>[3]['isPluginEnabled']>;
  scopeActivations?: Parameters<typeof attachInstalledSkills>[3]['scopeActivations'];
}) {
  // HTTP, UI and delegated tool admission all use the same live store and federation.
  const store = openIntegrationsStore(dataDir, testOrigin, timedClients(observability.outbound), {
    signInLink: ({ callbackUrl, workspaceId, serverId }) => signInLink(new URL(mcpSignInPath({ workspaceId, serverId }), callbackUrl).href),
    onConnected: () => installedSkills.federation.notify({}),
  });
  const installedSkills = attachInstalledSkills(skills, ownerId, observability.reporter, { store, testOrigin, isPluginEnabled, scopeActivations }, guidance);
  const integrations = bindIntegrations({ origin, ownerId, observability, store, federation: installedSkills.federation });
  const mcpRoster: PluginMcpRoster = {
    async provision(pluginId, servers) {
      for (const server of servers) {
        if (server.authMode !== 'none' || !URL.canParse(server.url)) continue;
        const endpoint = new URL(server.url);
        if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) continue;
        const key = { workspaceId: integrationsWorkspaceId, serverId: server.connectionId };
        if (await store.repo.findByServerId(key)) continue;
        try {
          // Installing the plugin is the owner's opt-in: its server arrives switched on. Which tools it gets is
          // Jini's default for empty lists. An unreachable one is kept switched off so the install still lists it.
          const record = { ...key, url: endpoint.href, transport: 'streamable_http', authMode: 'none', command: '', args: '',
            allowedToolNames: '', writeAllowedToolNames: '', expectedVersion: 0, principalId: ownerId, provisionedByPluginId: pluginId };
          await store.save({ ...record, enabled: true }).catch(async (error: unknown) => {
            if (!(error instanceof McpEndpointUnavailable)) throw error;
            await store.save({ ...record, enabled: false });
          });
        } catch (error) {
          if (!await store.repo.findByServerId(key)) observability.reporter.record({
            error: new Error('Unable to provision an Agent plugin MCP connection.', { cause: { name: (error as Error).name, code: (error as NodeJS.ErrnoException).code } }), step: 'Provision plugin MCP', operation: 'jenzi.integrations',
          });
        }
      }
    },
    async refresh() { await installedSkills.federation.refreshPluginRoster(); },
  };
  return { integrations, installedSkills, mcpRoster, closeIntegrationsStore: () => store.close() };
}
