import { PluginError } from '@jenzi/plugins';
import { AgentPluginError, type PluginMcpRoster } from '@jenzi/agent-plugins';
import { mcpSignInPath, openIntegrationsStore } from '@jenzi/integrations';
import { attachInstalledSkills } from './installed-extension-tools.ts';
import { bindIntegrations } from './slices/integrations.ts';
import type { ShellObservability } from './observability.ts';
import { provisionPluginMcp } from './plugin-mcp-roster.ts';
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
    observability: observability.outbound,
    signInLink: ({ callbackUrl, workspaceId, serverId }) => signInLink(new URL(mcpSignInPath({ workspaceId, serverId }), callbackUrl).href),
    onConnected: () => installedSkills.federation.notify({}),
  });
  const installedSkills = attachInstalledSkills(skills, ownerId, observability.reporter, { store, testOrigin, isPluginEnabled, scopeActivations }, guidance);
  const integrations = bindIntegrations({ origin, ownerId, observability, store, federation: installedSkills.federation });
  const mcpRoster: PluginMcpRoster = {
    provision: provisionPluginMcp({ store, ownerId, reporter: observability.reporter }),
    async refresh() { await installedSkills.federation.refreshPluginRoster(); },
  };
  return { integrations, installedSkills, mcpRoster, closeIntegrationsStore: () => store.close() };
}
