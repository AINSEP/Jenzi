// jini-first: glue — which plugin connectors Jenzi adds, and that they start on, is product policy.
import type { PluginMcpRoster } from '@jenzi/agent-plugins';
import { integrationsWorkspaceId, McpEndpointUnavailable, type openIntegrationsStore } from '@jenzi/integrations';
import type { ShellObservability } from './observability.ts';

/** Adds an Agent plugin's remote MCP servers to Connectors, switched on. Jini turns a new server's tools on when no list is named. */
export function provisionPluginMcp({ store, ownerId, reporter }: {
  store: ReturnType<typeof openIntegrationsStore>; ownerId: string; reporter: Pick<ShellObservability['reporter'], 'record'>;
}): PluginMcpRoster['provision'] {
  return async (pluginId, servers) => {
    for (const server of servers) {
      if ((server.authMode !== 'none' && server.authMode !== 'oauth') || !URL.canParse(server.url)) continue;
      const endpoint = new URL(server.url);
      if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) continue;
      const key = { workspaceId: integrationsWorkspaceId, serverId: server.connectionId };
      if (store.wasPluginMcpDismissed(key, pluginId)) continue;
      const saved = await store.repo.findByServerId(key);
      // Every later save raises the version, so an off switch still at version 1 is Jenzi's own, not the owner's.
      if (saved && (saved.enabled || saved.version !== 1 || saved.provisionedByPluginId !== pluginId)) continue;
      const save = (enabled: boolean) => store.save({ ...key, url: endpoint.href, transport: 'streamable_http',
        authMode: server.authMode, enabled, command: '', args: '',
        expectedVersion: saved?.version ?? 0, principalId: ownerId, provisionedByPluginId: pluginId });
      try {
        try {
          await save(true);
        } catch (error) {
          // The store switches a server on only once it answers. Keep an unreachable one and try again next refresh.
          if (!(error instanceof McpEndpointUnavailable)) throw error;
          if (!saved) await save(false);
        }
      } catch (error) {
        if (!await store.repo.findByServerId(key) && !store.wasPluginMcpDismissed(key, pluginId)) reporter.record({
          error: new Error('Unable to provision an Agent plugin MCP connection.', { cause: { name: (error as Error).name, code: (error as NodeJS.ErrnoException).code } }), step: 'Provision plugin MCP', operation: 'jenzi.integrations',
        });
      }
    }
  };
}
