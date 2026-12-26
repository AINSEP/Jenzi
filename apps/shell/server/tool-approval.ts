import { AsyncLocalStorage } from 'node:async_hooks';
import { ToolInputError, type ToolApprovalDecision, type ToolExecutionContext, type ToolExecutionOptions } from '@jini-ai/core';
import type { AgentToolScope } from './project-tools.ts';

export class ApprovalExpired extends ToolInputError {
  constructor() { super({ message: 'Approval expired without an answer. Request a new review.' }); }
}

type Card = Parameters<NonNullable<AgentToolScope['onConfirm']>>[0];

const shownItem = ({ title, details }: Card) => JSON.stringify([title, details]);

// Jini's binary confirmation delegate treats every thrown error as an internal
// failure. A handler-owned wait preserves the local card's shorter expiry and
// still lets Jini block competing writes, pause execution time and audit the answer.
export async function reviewTool(tool: string, context: ToolExecutionContext, options: ToolExecutionOptions | undefined,
  scope: AgentToolScope, describe: (tool: string, args: unknown, signal: AbortSignal) => Promise<Card | undefined>) {
  const { onConfirm, windowId, workspace } = scope;
  if (!onConfirm || !windowId) throw new ToolInputError({ message: 'This action needs approval in the active Jenzi chat.' });
  const { signal } = context;
  const revision = workspace?.snapshot.revision;
  const assertCurrent = () => {
    signal.throwIfAborted();
    if (scope.windowId !== windowId || scope.workspace?.id !== workspace?.id ||
        scope.workspace?.snapshot.revision.revisionId !== revision?.revisionId ||
        scope.workspace?.snapshot.revision.generation !== revision?.generation) {
      throw new ToolInputError({ message: 'The workspace changed. Request a new review.' });
    }
  };
  let decision: ToolApprovalDecision = 'abandoned';
  options?.onApprovalStateChange?.({ pending: true });
  try {
    const card = await describe(tool, context.input, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    assertCurrent();
    if (!card) throw new ToolInputError({ message: 'Approval is unavailable for this action. Check the selected item.' });
    const answer = await onConfirm({ ...card, toolSignal: signal, binding: { ...card.binding, operation: tool,
      ...(workspace && revision && { appId: workspace.id, revision: revision.revisionId, generation: revision.generation }) } });
    assertCurrent();
    if (answer !== 'confirm') {
      if (answer === 'deny') decision = 'declined';
      throw new ToolInputError({ message: answer === 'deny' ? 'The owner denied this action.' : 'Approval was interrupted.' });
    }
    // Removals act on an ID. Refuse if what that ID names is no longer what the owner read.
    const now = await describe(tool, context.input, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    assertCurrent();
    if (!now || shownItem(now) !== shownItem(card)) {
      throw new ToolInputError({ message: 'The selected item changed after the card was shown. Request a new review.' });
    }
    decision = 'approved';
  } catch (error) {
    if (error instanceof ApprovalExpired) decision = 'expired';
    throw error;
  } finally {
    options?.onApprovalStateChange?.({ pending: false, decision });
  }
}

/** Where the running tool call reports an open card, so Jini refuses other writes until it is answered. */
export const approvalReport = new AsyncLocalStorage<ToolExecutionOptions['onApprovalStateChange']>();

/** Cards shown from inside a tool's own work report their wait here. `reviewTool` reports its own cards. */
export function reportingCard(ask: NonNullable<AgentToolScope['onConfirm']>): NonNullable<AgentToolScope['onConfirm']> {
  return async card => {
    const report = approvalReport.getStore();
    if (!report) return ask(card);
    let decision: ToolApprovalDecision = 'abandoned';
    report({ pending: true });
    try {
      const answer = await ask(card);
      decision = answer === 'confirm' ? 'approved' : answer === 'deny' ? 'declined' : 'abandoned';
      return answer;
    } catch (error) {
      if (error instanceof ApprovalExpired) decision = 'expired';
      throw error;
    } finally {
      report({ pending: false, decision });
    }
  };
}
