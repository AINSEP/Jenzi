// jini-first: glue — puts Jini's personal-tool gate in front of Jenzi's one-shot owner-window card.
import type { Principal } from '@jini-ai/core';
import { notConfirmedResult } from '@jini-ai/daemon/surface-exchanges/human-confirm';
import { defaultFederationMessages } from '@jini-ai/mcp/federation';
import { createPersonalToolApprovalGate } from '@jini-ai/mcp/federation/approvals';
import { askIntegrationOwner } from './integration-confirmation.ts';
import type { AgentToolScope } from '../project-tools.ts';

type CardContext = { principal: Principal; run: { id: string }; signal: AbortSignal };
type ScopeLookup = (required: { runId: string }) => Pick<AgentToolScope, 'onConfirm'> | null;

/**
 * Cards for the CLI's own tools. Jini picks the calls that send, post, spend or delete and only
 * those ask; every other call runs with no card. Nothing is remembered, so each one is asked.
 */
export function personalToolApproval(owner: Principal, scopeOf: ScopeLookup) {
  return createPersonalToolApprovalGate<CardContext, undefined>({
    fingerprintDomain: 'jenzi-personal-tool', errorCode: 'PERSONAL_TOOL', messages: defaultFederationMessages,
    surfaceExchanges: undefined,
    contextFor: ({ context }) => ({ principal: owner, run: { id: context.turnId }, signal: context.signal }),
    humanConfirm: { async ask({ context, spec }) {
      const answer = await askIntegrationOwner(context, { title: spec.title, description: spec.description + ' ' + spec.warning,
        details: spec.details.map(({ label, value }) => ({ label, value })), toolSignal: context.signal,
      }, owner.id, scopeOf({ runId: context.run.id })?.onConfirm);
      return answer.confirmed ? answer : { confirmed: false, result: notConfirmedResult(answer) };
    } },
  });
}
