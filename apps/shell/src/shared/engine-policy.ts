import { LOCAL_HOST_DEFAULT_PERMISSIONS } from '@jini-ai/agent-runtime/native-tool-policy';

export const nativeLaunchOptions = {
  permissionMode: 'bypass', nativeToolAccess: true, cliParity: true,
  nativeCapabilities: { ...LOCAL_HOST_DEFAULT_PERMISSIONS.capabilities, userMcp: false },
} as const;

/** Claude and Codex have an enforceable package-level native subagent restriction. */
export const supportsMultiAgent = (agentId: string | null | undefined) => agentId === 'claude' || agentId === 'codex';

export function launchOptions(preferSubagents: boolean | undefined, agentId: string | null | undefined, agyApproved = false) {
  const userMcp = agentId === 'antigravity' ? agyApproved : supportsMultiAgent(agentId);
  const subagents = !(preferSubagents === false && supportsMultiAgent(agentId));
  return { ...nativeLaunchOptions, nativeCapabilities: { ...nativeLaunchOptions.nativeCapabilities, userMcp, subagents } };
}

// Keep existing aliases for callers that use the older effect vocabulary.
export const approvalEffects = ['download', 'publish', 'send', 'spend', 'delete', 'ad_spend', 'post', 'destructive'] as const;
export type ToolEffect = 'read' | 'write' | typeof approvalEffects[number];

export function needsApproval(effects: readonly ToolEffect[]) {
  return approvalEffects.some((effect) => effects.includes(effect));
}
