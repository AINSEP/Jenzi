import type { NativeCapabilities } from '@jini-ai/core/contracts/agents';
import type { AgentInventory } from './contracts.ts';

// The launch with every Agent permissions switch off. Also the launch for turns that must not
// touch the computer (preview repair, and Jenzi-wide chat with edits off), whatever is switched on.
export const nativeLaunchOptions = {
  permissionMode: 'restricted', nativeToolAccess: false, cliParity: false,
  nativeCapabilities: { shell: false, fileWrite: false, userMcp: false, subagents: false,
    userSettings: false, web: false, workflows: false, loginEnvironment: false },
} as const;

type EngineHints = Pick<AgentInventory, 'id' | 'supportsSubagents' | 'supportsNativeToolAccess' | 'fullCliAccessOnly'>;

export const supportsMultiAgent = (agentId: string | null | undefined, row?: EngineHints | null) =>
  !!row && row.id === agentId && row.supportsSubagents === true;

// Enable native subagents only after an engine's launch policy is ready for delegation.
export const enginesWithNativeSubagents: ReadonlySet<string> = new Set(['claude']);

export function supportsLaunchSubagents(agentId: string | null | undefined, row?: EngineHints | null) {
  return !!agentId && enginesWithNativeSubagents.has(agentId) && supportsMultiAgent(agentId, row)
    && row?.supportsNativeToolAccess === true && !row.fullCliAccessOnly;
}

/** `capabilities` are the owner's saved switches. A caller that has none gets no native access. */
export function baseLaunchOptions(agentId: string | null | undefined, row?: EngineHints | null,
  capabilities: NativeCapabilities = nativeLaunchOptions.nativeCapabilities) {
  // Jini turns each switch into the selected engine's own CLI flags, and refuses what an engine cannot honour.
  if (Object.values(capabilities).some(Boolean)) {
    return { permissionMode: 'bypass', nativeToolAccess: true, cliParity: true,
      nativeCapabilities: { ...capabilities } } as const;
  }
  if (row && (row.id !== agentId || row.fullCliAccessOnly || !row.supportsNativeToolAccess)) return nativeLaunchOptions;
  const options = nativeLaunchOptions;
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

/** The dock reports effective access. With everything off, the staged Codex bridge exposes no personal connectors. */
export function displayedLaunchOptions(_preferSubagents: boolean | undefined, agentId: string | null | undefined,
  row?: EngineHints | null, capabilities?: NativeCapabilities) {
  const options = baseLaunchOptions(agentId, row, capabilities);
  return options.cliParity ? options : { ...options, nativeCapabilities: { ...options.nativeCapabilities, userMcp: false } };
}
