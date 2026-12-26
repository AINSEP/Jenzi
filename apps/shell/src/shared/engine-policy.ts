import { resolveMultipleAgents } from '@jini-ai/agent-runtime';
import type { NativeCapabilities } from '@jini-ai/core/contracts/agents';
import { baseLaunchOptions, nativeLaunchOptions as lockedLaunchOptions, supportsLaunchSubagents } from './engine-policy-display.ts';

export { displayedLaunchOptions, enginesWithNativeSubagents, nativeLaunchOptions, supportsMultiAgent } from './engine-policy-display.ts';

export function launchOptions(preferSubagents: boolean | undefined, agentId: string | null | undefined,
  _agyApproved = false, repair = false, row?: Parameters<typeof baseLaunchOptions>[1], capabilities?: NativeCapabilities) {
  const granted = repair ? lockedLaunchOptions.nativeCapabilities : capabilities ?? lockedLaunchOptions.nativeCapabilities;
  const supported = granted.subagents && supportsLaunchSubagents(agentId, row);
  const { guidance } = resolveMultipleAgents({ on: preferSubagents === true && supported, supportsSubagents: supported });
  const options = baseLaunchOptions(agentId, row, granted);
  return { ...options, ...(guidance && { multipleAgentsGuidance: guidance }) };
}

// Keep existing aliases for callers that use the older effect vocabulary.
export const approvalEffects = ['download', 'publish', 'send', 'spend', 'delete', 'ad_spend', 'post', 'destructive'] as const;
export type ToolEffect = 'read' | 'write' | typeof approvalEffects[number];

export function needsApproval(effects: readonly ToolEffect[]) {
  return approvalEffects.some((effect) => effects.includes(effect));
}
