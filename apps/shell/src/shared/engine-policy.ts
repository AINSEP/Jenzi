import { opencodeEngineId, type AgentInventory } from './contracts.ts';
import { LOCAL_HOST_DEFAULT_PERMISSIONS } from '@jini-ai/agent-runtime/native-tool-policy';

export const nativeLaunchOptions = {
  permissionMode: 'bypass', nativeToolAccess: true, cliParity: true,
  nativeCapabilities: { ...LOCAL_HOST_DEFAULT_PERMISSIONS.capabilities, userMcp: false },
} as const;

type EngineHints = Pick<AgentInventory, 'id' | 'supportsSubagents' | 'supportsNativeToolAccess' | 'fullCliAccessOnly'>;

export const supportsMultiAgent = (agentId: string | null | undefined, row?: EngineHints | null) =>
  !!row && row.id === agentId && row.supportsSubagents === true;

export function launchOptions(preferSubagents: boolean | undefined, agentId: string | null | undefined,
  agyApproved = false, repair = false, row?: EngineHints | null) {
  const matched = row && row.id === agentId ? row : undefined;
  // Antigravity needs full CLI access. Only its existing registration flow can grant personal MCP.
  if (!repair && agentId === 'antigravity') return { ...nativeLaunchOptions,
    nativeCapabilities: { ...nativeLaunchOptions.nativeCapabilities, userMcp: agyApproved } };
  // Codex always uses the read-only sandbox. Both reviewed adapters stage the app bridge
  // with native tools disabled for a repair or read-only lobby turn.
  if (agentId === 'codex' || (repair && matched?.supportsNativeToolAccess)) return {
    ...nativeLaunchOptions, cliParity: false, nativeToolAccess: false,
    ...(agentId === 'claude' ? { allowedTools: ['mcp__jini__*'] } : {}),
    nativeCapabilities: { ...nativeLaunchOptions.nativeCapabilities, shell: false, fileWrite: false,
      userMcp: true, userSettings: !repair, subagents: false, web: false, workflows: false } };
  // Keep the eval-only runtime restricted. Unknown agents never inherit the broad local owner policy.
  if (agentId === opencodeEngineId || !matched?.supportsNativeToolAccess || matched.fullCliAccessOnly) {
    return { ...nativeLaunchOptions, permissionMode: 'restricted' as const, cliParity: false, nativeToolAccess: false,
      nativeCapabilities: { ...nativeLaunchOptions.nativeCapabilities, shell: false, fileWrite: false,
        userMcp: false, userSettings: false, subagents: false, web: false, workflows: false } };
  }
  return { ...nativeLaunchOptions, nativeCapabilities: { ...nativeLaunchOptions.nativeCapabilities,
    userMcp: true, subagents: preferSubagents !== false && supportsMultiAgent(agentId, matched) } };
}

/** The policy the dock shows in its permissions menu and runtime warning. Antigravity's MCP switch
 * is on here: Jenzi registers its tools with agy itself on the first run, so a warning before the
 * first message would only tell the owner to flip a switch that Jenzi controls. */
export function displayedLaunchOptions(preferSubagents: boolean | undefined, agentId: string | null | undefined, row?: EngineHints | null) {
  return launchOptions(preferSubagents, agentId, agentId === 'antigravity', false, row);
}

// Keep existing aliases for callers that use the older effect vocabulary.
export const approvalEffects = ['download', 'publish', 'send', 'spend', 'delete', 'ad_spend', 'post', 'destructive'] as const;
export type ToolEffect = 'read' | 'write' | typeof approvalEffects[number];

export function needsApproval(effects: readonly ToolEffect[]) {
  return approvalEffects.some((effect) => effects.includes(effect));
}
