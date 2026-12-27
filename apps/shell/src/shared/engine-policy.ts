import { resolveMultipleAgents } from '@jini-ai/agent-runtime';
import type { NativeCapabilities } from '@jini-ai/core/contracts/agents';
import { baseLaunchOptions, nativeLaunchOptions as lockedLaunchOptions, supportsLaunchSubagents } from './engine-policy-display.ts';

export { displayedLaunchOptions, enginesWithNativeSubagents, nativeLaunchOptions, supportsMultiAgent } from './engine-policy-display.ts';

export function launchOptions(preferSubagents: boolean | undefined, agentId: string | null | undefined,
  _agyApproved = false, repair = false, row?: Parameters<typeof baseLaunchOptions>[1], capabilities?: NativeCapabilities) {
  const granted = repair ? lockedLaunchOptions.nativeCapabilities : capabilities;
  const supported = granted?.subagents !== false && supportsLaunchSubagents(agentId, row);
  const { subagents, guidance } = resolveMultipleAgents({ on: preferSubagents === true && supported, supportsSubagents: supported });
  const base = baseLaunchOptions(agentId, row, granted);
  // A caller with no saved switches gets native delegation alone, never full access.
  const options = subagents && !granted
    ? { ...base, nativeCapabilities: { ...base.nativeCapabilities, subagents } } : base;
  return { ...options, ...(guidance && { multipleAgentsGuidance: guidance }) };
}

// Keep existing aliases for callers that use the older effect vocabulary.
// A download has no card (owner decision). It stays an effect so tool catalogs stay truthful.
export const approvalEffects = ['publish', 'send', 'spend', 'delete', 'ad_spend', 'post', 'destructive'] as const;
export type ToolEffect = 'read' | 'write' | 'download' | typeof approvalEffects[number];

export function needsApproval(effects: readonly ToolEffect[]) {
  return approvalEffects.some((effect) => effects.includes(effect));
}
