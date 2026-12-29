import { jenziExtensionApprovalCards } from '@jenzi/integrations';
import { classifyToolCallApproval, ToolInputError, type ToolRegistration } from '@jini-ai/core';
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
    || (declaredEffects !== undefined && needsApproval(declaredEffects));

  return {
    ...registration,
    descriptor: { ...descriptor, requiresConfirmation: false },
    async handler(context, options) {
      const effect = descriptor.sideEffects === 'spends-money' ? 'spends-money' : undefined;
      const risk = classifyToolCallApproval({
        toolName: descriptor.id, args: context.input, effect, settings: jenziExtensionApprovalCards,
      });
      if (!needsCard && risk.confirmation === 'none') return handler(context, options);
      const answer = await askIntegrationOwner(context, {
        title: 'Approve guide tool action?',
        description: descriptor.metadata?.summary ?? descriptor.description ?? descriptor.id,
        danger: risk.confirmation === 'confirm-destructive',
        details: [{ label: 'Tool', value: descriptor.id }, ...risk.actions.map(value => ({ label: 'Action', value }))],
      }, ownerId, ownerConfirmation(), options);
      if (!answer.confirmed) throw new ToolInputError({ message: answer.reason === 'declined'
        ? 'The guide tool action was not approved.' : notConfirmedResult(answer).note });
      context.signal.throwIfAborted();
      return handler(context, options);
    },
  };
}
