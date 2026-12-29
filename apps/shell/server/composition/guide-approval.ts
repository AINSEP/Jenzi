import { isReadOnlyTool, ToolInputError, type ToolRegistration } from '@jini-ai/core';
import { notConfirmedResult } from '@jini-ai/daemon/surface-exchanges/human-confirm';
import { needsApproval, type ToolEffect } from '../../src/shared/engine-policy.ts';
import type { AgentToolScope } from '../project-tools.ts';
import { askIntegrationOwner } from './integration-confirmation.ts';

/** Jenzi binds its guide registrations to the same owner card as the other delegated tools. */
export function withGuideApproval(registration: ToolRegistration, declaredEffects: readonly ToolEffect[] | undefined,
  ownerId: string, ownerConfirmation: () => AgentToolScope['onConfirm']): ToolRegistration {
  const { descriptor, handler } = registration;
  const classification = descriptor.metadata?.approval?.class;
  const needsCard = descriptor.requiresConfirmation || descriptor.sideEffects === 'deletes-durable-state'
    || classification === 'publish' || classification === 'delete' || classification === 'trash'
    || (declaredEffects ? needsApproval(declaredEffects) : !isReadOnlyTool({ descriptor }));
  if (!needsCard) return registration;

  return {
    ...registration,
    descriptor: { ...descriptor, requiresConfirmation: false },
    async handler(context, options) {
      const answer = await askIntegrationOwner(context, {
        title: 'Approve guide tool action?',
        description: descriptor.metadata?.summary ?? descriptor.description ?? descriptor.id,
        details: [{ label: 'Tool', value: descriptor.id }],
      }, ownerId, ownerConfirmation(), options);
      if (!answer.confirmed) throw new ToolInputError({ message: answer.reason === 'declined'
        ? 'The guide tool action was not approved.' : notConfirmedResult(answer).note });
      context.signal.throwIfAborted();
      return handler(context, options);
    },
  };
}
