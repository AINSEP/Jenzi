import type { AgentInventory } from './contracts.ts';

// A workspace can be created midway through a lobby turn. Use the same policy from
// the first token through every resume, independently of saved dock preferences.
export const nativeLaunchOptions = {
  permissionMode: 'restricted', nativeToolAccess: false, cliParity: false,
  nativeCapabilities: { shell: false, fileWrite: false, userMcp: false, subagents: false,
    userSettings: false, web: false, workflows: false, loginEnvironment: false },
} as const;

type EngineHints = Pick<AgentInventory, 'id' | 'supportsSubagents' | 'supportsNativeToolAccess' | 'fullCliAccessOnly'>;

export const supportsMultiAgent = (agentId: string | null | undefined, row?: EngineHints | null) =>
  !!row && row.id === agentId && row.supportsSubagents === true;

export function launchOptions(_preferSubagents: boolean | undefined, agentId: string | null | undefined,
  _agyApproved = false, _repair = false, row?: EngineHints | null) {
  if (row && (row.id !== agentId || row.fullCliAccessOnly || !row.supportsNativeToolAccess)) return nativeLaunchOptions;
  // Jini 0.7.20 requires Codex's existing MCP consent to start. Its native tool lock
  // separately strips personal MCP and settings from the staged home and disables
  // plugins, apps and skill installation in the CLI on both creation and resume.
  if (agentId === 'codex') return { ...nativeLaunchOptions,
    nativeCapabilities: { ...nativeLaunchOptions.nativeCapabilities, userMcp: true } };
  if (agentId === 'claude') return { ...nativeLaunchOptions, chromeIntegration: false,
    // Reads and shell tools are disabled separately. Keep implicit context and
    // hook execution outside the app off on both fresh and resumed turns.
    settings: JSON.stringify({ autoMemoryEnabled: false, disableAllHooks: true,
      permissions: { blockReadsOutsideWorkingDirectories: true } }),
    allowedTools: ['mcp__jini__*'],
    disallowedTools: ['Read', 'Glob', 'Grep', 'NotebookRead', 'LSP', 'PowerShell', 'Skill', 'TaskOutput',
      'SendMessage', 'TeamCreate', 'TeamDelete', 'mcp__claude-in-chrome__*'] };
  return nativeLaunchOptions;
}

/** The dock reports effective access. A staged Codex bridge exposes no personal connectors. */
export function displayedLaunchOptions(preferSubagents: boolean | undefined, agentId: string | null | undefined, row?: EngineHints | null) {
  return { ...launchOptions(preferSubagents, agentId, false, false, row), nativeCapabilities: nativeLaunchOptions.nativeCapabilities };
}

// Keep existing aliases for callers that use the older effect vocabulary.
export const approvalEffects = ['download', 'publish', 'send', 'spend', 'delete', 'ad_spend', 'post', 'destructive'] as const;
export type ToolEffect = 'read' | 'write' | typeof approvalEffects[number];

export function needsApproval(effects: readonly ToolEffect[]) {
  return approvalEffects.some((effect) => effects.includes(effect));
}
