// jini-first: glue — use the same Jenzi settings labels in the dock and runtime admission.
import type { NativeCapabilities } from '@jini-ai/core/contracts/agents';

export const permissionLabels = {
  shell: ['Shell', 'Run native commands.'], fileWrite: ['File edits', 'Create and edit files directly.'],
  userMcp: ['Personal MCP servers', 'Use the CLI’s configured MCP tools.'], subagents: ['Subagents', 'Delegate work on engines that support it.'],
  userSettings: ['Personal settings', 'Load the CLI’s own settings.'], web: ['Web tools', 'Use the engine’s native web tools.'],
  workflows: ['Workflows', 'Use the CLI’s native workflows.'], loginEnvironment: ['Login environment', 'Use the local CLI environment.'],
} satisfies Record<keyof NativeCapabilities, [string, string]>;
