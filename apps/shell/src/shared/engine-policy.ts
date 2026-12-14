import { LOCAL_HOST_DEFAULT_PERMISSIONS } from '@jini-ai/agent-runtime/native-tool-policy';

export const nativeLaunchOptions = {
  permissionMode: 'bypass', nativeToolAccess: true, cliParity: true,
  nativeCapabilities: { ...LOCAL_HOST_DEFAULT_PERMISSIONS.capabilities, userMcp: false },
} as const;

/** Claude and Codex have an enforceable package-level native subagent restriction. */
export const supportsMultiAgent = (agentId: string | null | undefined) => agentId === 'claude' || agentId === 'codex';

export function launchOptions(preferSubagents: boolean | undefined, agentId: string | null | undefined, agyApproved = false, repair = false) {
  // OpenCode is admitted only by the isolated eval profile. Give it an explicit
  // scoped policy: adding the engine name alone would otherwise inherit the
  // broad default branch and its native settings. 'restricted' is the only
  // non-bypass mode Jini accepts; any other value is read as bypass and would
  // pass OpenCode --dangerously-skip-permissions.
  if (agentId === 'opencode') return { ...nativeLaunchOptions, permissionMode: 'restricted' as const, cliParity: false, nativeToolAccess: false,
    nativeCapabilities: { ...nativeLaunchOptions.nativeCapabilities, shell: false, fileWrite: false,
      userMcp: false, userSettings: false, subagents: false, web: false, workflows: false } };
  // 0.7.8 requires the MCP switch on for admission. With native tools locked, both
  // package adapters stage only the app bridge and do not inherit personal MCP.
  // Ordinary Codex turns use the read-only sandbox and Jenzi bridge. Keep
  // the normal settings policy there until Jini removes its obsolete skills
  // override. Repairs retain their existing stricter, isolated settings.
  if (repair || agentId === 'codex') return { ...nativeLaunchOptions, cliParity: false, nativeToolAccess: false,
    ...(agentId === 'claude' ? { allowedTools: ['mcp__jini__*'] } : {}),
    nativeCapabilities: { ...nativeLaunchOptions.nativeCapabilities, shell: false, fileWrite: false,
      userMcp: true, userSettings: !repair, subagents: false, web: false, workflows: false } };
  const userMcp = agentId === 'antigravity' ? agyApproved : supportsMultiAgent(agentId);
  const subagents = !(preferSubagents === false && supportsMultiAgent(agentId));
  return { ...nativeLaunchOptions, nativeCapabilities: { ...nativeLaunchOptions.nativeCapabilities, userMcp, subagents } };
}

/** The policy the dock shows in its permissions menu and runtime warning. Antigravity's MCP switch
 * is on here: the server decides approval per run and asks the owner then, so a warning before
 * the first message would only tell the owner to flip a switch that Jenzi controls. */
export function displayedLaunchOptions(preferSubagents: boolean | undefined, agentId: string | null | undefined) {
  return launchOptions(preferSubagents, agentId, agentId === 'antigravity');
}

// Keep existing aliases for callers that use the older effect vocabulary.
export const approvalEffects = ['download', 'publish', 'send', 'spend', 'delete', 'ad_spend', 'post', 'destructive'] as const;
export type ToolEffect = 'read' | 'write' | typeof approvalEffects[number];

export function needsApproval(effects: readonly ToolEffect[]) {
  return approvalEffects.some((effect) => effects.includes(effect));
}
