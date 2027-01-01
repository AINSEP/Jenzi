import type { ToolRegistration } from '@jini-ai/core';

type ScopeLookup = (input: { runId: string }) => { readOnlyLobby?: boolean } | null;

// What Jenzi-wide chat may use while the owner's "Jenzi-wide chat can edit apps" setting is off.
const readOnlyLobbyTools = new Set(['apps.list', 'apps.inspect', 'chat.run_history', 'apps.open', 'shell.page_context', 'shell.open_page',
  'shell.back', 'shell.forward', 'observability.status', 'settings.local_access.get', 'settings.local_access.set']);

export const allowedInScope = (tool: string, scope?: { readOnlyLobby?: boolean } | null) =>
  !scope?.readOnlyLobby || readOnlyLobbyTools.has(tool);

/**
 * Apply the setting above to every registered tool. Each chat mode registers its tools through this: a model
 * can request a tool by ID without consulting the advertised catalog.
 */
export function withScopePolicy(registrations: readonly ToolRegistration[], scopeOf: ScopeLookup): ToolRegistration[] {
  return registrations.map(entry => ({
    ...entry,
    policy: { ...entry.policy, authorize: input =>
      allowedInScope(entry.descriptor.id, scopeOf({ runId: input.run.id })) ? entry.policy.authorize(input) : 'deny' },
  }));
}
