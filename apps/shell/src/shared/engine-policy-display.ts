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

// Enable native subagents only after an engine's launch policy is ready for delegation.
export const enginesWithNativeSubagents: ReadonlySet<string> = new Set([]);

export function supportsLaunchSubagents(agentId: string | null | undefined, row?: EngineHints | null) {
  return !!agentId && enginesWithNativeSubagents.has(agentId) && supportsMultiAgent(agentId, row)
    && row?.supportsNativeToolAccess === true && !row.fullCliAccessOnly;
}

export function baseLaunchOptions(agentId: string | null | undefined, row?: EngineHints | null, subagents = false) {
  if (row && (row.id !== agentId || row.fullCliAccessOnly || !row.supportsNativeToolAccess)) return nativeLaunchOptions;
  const options = subagents
    ? { ...nativeLaunchOptions, nativeCapabilities: { ...nativeLaunchOptions.nativeCapabilities, subagents } }
    : nativeLaunchOptions;
  // Jini 0.7.20 requires Codex's existing MCP consent to start. Its native tool lock
  // separately strips personal MCP and settings from the staged home and disables
  // plugins, apps and skill installation in the CLI on both creation and resume.
  if (agentId === 'codex') return { ...options,
    nativeCapabilities: { ...options.nativeCapabilities, userMcp: true } };
  if (agentId === 'claude') return { ...options, chromeIntegration: false,
    // userSettings:false forces blank setting sources on creation and resume.
    // Leave hooks unset so Jini can add its owner-turn guard for eligible chats.
    settings: JSON.stringify({ autoMemoryEnabled: false,
      permissions: { blockReadsOutsideWorkingDirectories: true } }),
    allowedTools: ['mcp__jini__*'],
    disallowedTools: ['Read', 'Glob', 'Grep', 'NotebookRead', 'LSP', 'PowerShell', 'Skill', 'TaskOutput',
      'SendMessage', 'TeamCreate', 'TeamDelete', 'mcp__claude-in-chrome__*'] };
  return options;
}

/** The dock reports effective access. A staged Codex bridge exposes no personal connectors. */
export function displayedLaunchOptions(preferSubagents: boolean | undefined, agentId: string | null | undefined, row?: EngineHints | null) {
  const options = baseLaunchOptions(agentId, row, preferSubagents === true && supportsLaunchSubagents(agentId, row));
  return { ...options, nativeCapabilities: { ...options.nativeCapabilities, userMcp: false } };
}
