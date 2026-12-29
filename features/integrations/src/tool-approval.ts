// jini-first: glue — Map the operation names used by Jenzi's connected tools to Jini's classifier.
import { classifyToolCallApproval } from '@jini-ai/core';
import type { ApprovalCardsSettings } from '@jini-ai/core/settings';

export const jenziExtensionApprovalCards: ApprovalCardsSettings = Object.freeze({
  deletion: true, spending: true, outbound: true, access: false, toolChanges: false, browserActions: false,
});

type Call = Parameters<typeof classifyToolCallApproval>[0];

export function classifyJenziExtensionCall(call: Call) {
  const toolName = call.toolName === 'table_operation' ? 'execute_table_operation'
    : call.toolName === 'generate_media' ? 'generate_image' : call.toolName;
  return classifyToolCallApproval({ ...call, toolName, settings: jenziExtensionApprovalCards });
}
