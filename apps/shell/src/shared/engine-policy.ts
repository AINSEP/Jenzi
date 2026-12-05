import { LOCAL_HOST_DEFAULT_PERMISSIONS } from '@jini-ai/agent-runtime/native-tool-policy';

export const nativeLaunchOptions = {
  permissionMode: 'bypass', nativeToolAccess: true, cliParity: true,
  nativeCapabilities: LOCAL_HOST_DEFAULT_PERMISSIONS.capabilities,
} as const;

// OM's effect vocabulary: publishing is posting, destructive actions are deletions.
export const approvalEffects = ['ad_spend', 'post', 'publish', 'send', 'destructive'] as const;
export type ToolEffect = 'read' | 'write' | typeof approvalEffects[number];

export function needsApproval(effects: readonly ToolEffect[]) {
  return approvalEffects.some((effect) => effects.includes(effect));
}
