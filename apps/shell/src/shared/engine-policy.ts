import { resolveMultipleAgents } from '@jini-ai/agent-runtime';
import { createMcpOnlyToolPolicy } from '@jini-ai/agent-runtime/native-tool-policy';
import type { NativeCapabilities } from '@jini-ai/core/contracts/agents';
import { baseLaunchOptions, hostDeniedTools, nativeLaunchOptions as lockedLaunchOptions, supportsLaunchSubagents } from './engine-policy-display.ts';

export { displayedLaunchOptions, enginesWithNativeSubagents, nativeLaunchOptions, supportsMultiAgent } from './engine-policy-display.ts';

export function launchOptions(preferSubagents: boolean | undefined, agentId: string | null | undefined,
  _agyApproved = false, repair = false, row?: Parameters<typeof baseLaunchOptions>[1], capabilities?: NativeCapabilities) {
  const granted = repair ? lockedLaunchOptions.nativeCapabilities : capabilities;
  const supported = !repair && supportsLaunchSubagents(agentId, row);
  const { subagents, guidance } = resolveMultipleAgents({ on: preferSubagents === true && supported, supportsSubagents: supported });
  const base = baseLaunchOptions(agentId, row, granted);
  if (!subagents) return base;
  // Keep the restricted launch when delegation is the only native capability in use.
  if (!base.nativeToolAccess) {
    return { ...base, ...createMcpOnlyToolPolicy({ allowedTools: base.allowedTools ?? [] }, {
      subagents, disallowedTools: hostDeniedTools,
    }), multipleAgentsGuidance: guidance };
  }
  return { ...base, nativeCapabilities: { ...base.nativeCapabilities, subagents }, multipleAgentsGuidance: guidance };
}

// Keep existing aliases for callers that use the older effect vocabulary.
// A download has no card (owner decision). It stays an effect so tool catalogs stay truthful.
export const approvalEffects = ['publish', 'send', 'spend', 'delete', 'ad_spend', 'post', 'destructive'] as const;
export type ToolEffect = 'read' | 'write' | 'download' | typeof approvalEffects[number];

export function needsApproval(effects: readonly ToolEffect[]) {
  return approvalEffects.some((effect) => effects.includes(effect));
}
