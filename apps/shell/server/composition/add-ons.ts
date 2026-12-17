import { PluginError } from '@jenzi/plugins';
import { AgentPluginError } from '@jenzi/agent-plugins';
import { openIntegrationsStore } from '@jenzi/integrations';
import { attachInstalledSkills } from './installed-extension-tools.ts';
import { bindIntegrations } from './slices/integrations.ts';
import type { ShellObservability } from './observability.ts';

export function describePluginRefusal(error: unknown) {
  if (error instanceof PluginError || error instanceof AgentPluginError) {
    return { error: error.message, code: error.code };
  }
}

export function bindLocalIntegrations({ dataDir, origin, ownerId, observability, skills, guidance, testOrigin }: {
  dataDir: string; origin: string; ownerId: string; observability: ShellObservability;
  skills: Parameters<typeof attachInstalledSkills>[0]; guidance?: Parameters<typeof attachInstalledSkills>[4]; testOrigin?: string;
}) {
  // HTTP, UI and delegated tool admission all use the same live store and federation.
  const store = openIntegrationsStore(dataDir, testOrigin);
  const installedSkills = attachInstalledSkills(skills, ownerId, observability.reporter, { store, testOrigin }, guidance);
  const integrations = bindIntegrations({ origin, ownerId, observability, store, federation: installedSkills.federation });
  return { integrations, installedSkills, closeIntegrationsStore: () => store.close() };
}
