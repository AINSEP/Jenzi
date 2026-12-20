import { isReadOnlyTool, ToolInputError, type ToolRegistration } from '@jini-ai/core';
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
    || (declaredEffects ? declaredEffects.some(effect => effect !== 'download' && needsApproval([effect])) : !isReadOnlyTool({ descriptor }));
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
      if (!answer.confirmed) throw new ToolInputError({ message: 'The guide tool action was not approved.' });
      context.signal.throwIfAborted();
      return handler(context, options);
    },
  };
}
