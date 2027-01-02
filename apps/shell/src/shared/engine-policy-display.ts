import { agentPermissionRunOptions, changeAgentPermissions } from '@jini-ai/agent-runtime/agent-permissions';
import type { NativeCapabilities, RuntimeBuildOptions } from '@jini-ai/core/contracts/agents';
import type { AgentInventory } from './contracts.ts';

type LaunchPolicy = RuntimeBuildOptions & { nativeCapabilities: NativeCapabilities };
const allOff = changeAgentPermissions({ enabled: false });
/** Denied beyond Jini's own list: the browser extension's tools act in the owner's signed-in Chrome. */
export const hostDeniedTools = ['mcp__claude-in-chrome__*'];

/** Jini turns the switches into run options. A missing switch counts as on there, so always pass the full record. */
function permissionOptions(agentId: string | null | undefined, saved: NativeCapabilities, disallowedTools?: string[]): LaunchPolicy {
  return { ...agentPermissionRunOptions({ agentId: agentId ?? undefined, saved }, { disallowedTools }), nativeCapabilities: { ...saved } };
}

// The launch with every Agent permissions switch off. Also the launch for turns that must not
// touch the computer (preview repair, and Jenzi-wide chat with edits off), whatever is switched on.
export const nativeLaunchOptions = permissionOptions(undefined, allOff);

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
  capabilities: NativeCapabilities = allOff): LaunchPolicy {
  // Jini turns each switch into the selected engine's own CLI flags, and refuses what an engine cannot honour.
  if (Object.values(capabilities).some(Boolean)) return permissionOptions(agentId, capabilities);
  // Jini's locked policy carries an MCP allow-list, and OpenCode refuses to start with one unless it has a
  // private config home (bug#9370).
  if (agentId === 'opencode') return { ...nativeLaunchOptions, allowedTools: undefined };
  if (row &&(row.id !== agentId || row.fullCliAccessOnly || !row.supportsNativeToolAccess)) return nativeLaunchOptions;
  // Jini 0.7.20 requires Codex's existing MCP consent to start. Its native tool lock
  // separately strips personal MCP and settings from the staged home and disables
  // plugins, apps and skill installation in the CLI on both creation and resume.
  if (agentId === 'codex') return { ...nativeLaunchOptions, nativeCapabilities: { ...allOff, userMcp: true } };
  if (agentId === 'claude') return { ...permissionOptions(agentId, allOff, hostDeniedTools),
    // Jini's locked settings turn hooks off. Leave them unset so Jini can add its owner-turn guard for eligible chats.
    settings: JSON.stringify({ autoMemoryEnabled: false,
      permissions: { blockReadsOutsideWorkingDirectories: true } }) };
  return nativeLaunchOptions;
}

/** The dock reports effective access. With everything off, the staged Codex bridge exposes no personal connectors. */
export function displayedLaunchOptions(_preferSubagents: boolean | undefined, agentId: string | null | undefined,
  row?: EngineHints | null, capabilities?: NativeCapabilities) {
  const options = baseLaunchOptions(agentId, row, capabilities);
  return options.cliParity ? options : { ...options, nativeCapabilities: { ...options.nativeCapabilities, userMcp: false } };
}
