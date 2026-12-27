// jini-first: glue — binds Jini's confirmation ports to the Jenzi owner card; the timer is Jini's createTimeoutScheduler.
import { resolveApproval, ToolInputError, type ToolExecutionContext, type ToolExecutionOptions } from '@jini-ai/core';
import type { SurfaceCardSecretForm, SurfaceCardSecretOptions, SurfaceCardSecretSpec, SurfaceDetail } from '@jini-ai/core/contracts/cards';
import type { HumanConfirmToolSteps } from '@jini-ai/core/contracts/site/human-confirm';
import { createTimeoutScheduler } from '@jini-ai/daemon/scheduler';
import { askThenReport, createSurfaceExchangeStore, SURFACE_DISMISSED_PARAM } from '@jini-ai/daemon/surface-exchanges';
import { approvalToolHandler, notConfirmedResult, requireAccessApprover } from '@jini-ai/daemon/surface-exchanges/human-confirm';
import { createRandomUuidGenerator, createSystemClock } from '@jini-ai/platform/system';
import { defineSecretCardTool } from '@jini-ai/ui/mcp-ui/secret-card';
import type { AgentToolScope } from '../project-tools.ts';

type Confirmation = Parameters<NonNullable<AgentToolScope['onConfirm']>>[0];
const display = (details: readonly SurfaceDetail[]) => details.map(({ label, value }) => ({
  label, value: typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? '',
}));
const callDescription = (description: string | undefined, warning: string | undefined) =>
  [description, warning].filter(Boolean).join(' ');

export function askIntegrationOwner(ctx: Pick<ToolExecutionContext, 'principal' | 'signal'>, card: Confirmation, ownerId: string,
  confirm: AgentToolScope['onConfirm'], options?: ToolExecutionOptions) {
  if (!confirm || ctx.principal.id !== ownerId) throw new ToolInputError({ message: 'This action needs confirmation in the owning Jenzi window.' });
  return resolveApproval({ signal: ctx.signal, askHuman: async () =>
    await confirm(card) === 'confirm' ? { confirmed: true } : { confirmed: false, reason: 'declined' } }, options);
}

/** Bind Tovu's Jini confirmation ports to Jenzi's existing one-shot, owner-window card. */
export function integrationConfirmation(ownerId: string, scopeOf: (required: { runId: string }) => AgentToolScope | null) {
  const surfaceExchanges = createSurfaceExchangeStore({ scheduler: createTimeoutScheduler({}), clock: createSystemClock(),
    idGenerator: createRandomUuidGenerator(), defaultChannel: 'mcp-ui' });
  const surfaces = { surfaceExchanges, async assertAccessApprover({ principalId }: { principalId: string }) {
    if (principalId !== ownerId) throw new ToolInputError({ message: 'Only the local owner may approve this integration change.' });
  } };
  function ask(ctx: ToolExecutionContext, card: Confirmation, options?: ToolExecutionOptions) {
    return askIntegrationOwner(ctx, card, ownerId, scopeOf({ runId: ctx.run.id })?.onConfirm, options);
  }

  function bindApproval<T>(steps: HumanConfirmToolSteps<T>, options?: { flag?: string; batch?: boolean }) {
    return approvalToolHandler({ ...steps, async confirm({ ctx, spec }, optional) {
      await requireAccessApprover({ surfaces, principalId: ctx.principal.id, toolId: spec.toolId, access: spec.access });
      const grants = spec.access?.resources.flatMap(resource => [
        { label: resource.label + ' — current access', value: resource.previous },
        { label: resource.label + ' — proposed access', value: resource.proposed },
      ]) ?? [];
      return ask(ctx, { title: spec.title, description: callDescription(spec.description, spec.warning),
        details: display([...spec.details, ...grants]) }, optional);
    }, combineDescriptions: ({ descriptions }) => ({
      ...descriptions[0]!, title: `Permanently delete ${descriptions.length} selections?`,
      description: 'Review every target below. One confirmation approves this batch.',
      details: descriptions.flatMap(description => description.details),
      warning: [...new Set(descriptions.map(description => description.warning).filter(Boolean))].join('\n'),
    }) }, options);
  }

  // The published setup card owns prepare/save, version rechecks and outcomes. For an anonymous
  // endpoint every field is already public and fixed. Only the owner can submit those shown values.
  function defineAnonymousCard<Prep, Saved, Result>(spec: SurfaceCardSecretSpec<Prep, Saved, Result>, options?: SurfaceCardSecretOptions) {
    let proposal: SurfaceCardSecretForm | undefined;
    const card = defineSecretCardTool({ ...spec, form(input) {
      const form = spec.form(input);
      if (form.fields.some(field => field.secret)) throw new ToolInputError({ message: 'Only no-sign-in integrations are supported.' });
      // Saving a new connection turns every tool on, so its card must not say "None".
      const isNew = (input.prep as { isUpdate?: boolean }).isUpdate === false;
      return proposal = !form.details ? form : { ...form, details: form.details.map(detail =>
        (detail.label === 'Allowed tools' || detail.label === 'May write')
          && (detail.value === '*' || (isNew && detail.value === 'None')) ? { ...detail, value: 'All tools' } : detail) };
    } }, options);
    return { ...card, handler: (deps: Parameters<typeof card.handler>[0]) => (ctx: ToolExecutionContext, options?: ToolExecutionOptions) => {
      return card.handler({ ...deps, askThenReport: async args => {
        if (!proposal) throw new ToolInputError({ message: 'This connection has no prepared setup.' });
        const fields = proposal.fields.filter(field => field.value !== undefined);
        const values = Object.fromEntries(fields.map(field => [field.name, field.value]));
        const answer = await ask(ctx, { title: proposal.title,
          description: 'Review this exact connection. To edit the fields yourself, open Add-ons → Integrations.',
          details: display([...(proposal.details ?? []), ...fields.map(field => ({ label: field.label, value: field.value }))]),
        }, options);
        if (ctx.signal.aborted) return (await args.handle({ status: 'abandoned' })).result;
        const delivered = surfaceExchanges.deliver({ exchangeId: args.exchange.id, principalId: ctx.principal.id,
          params: answer.confirmed ? values : { [SURFACE_DISMISSED_PARAM]: true },
        }, { toolId: spec.toolId, channel: 'mcp-ui' });
        if (!delivered.ok) return (await args.handle({ status: 'abandoned' })).result;
        return askThenReport(args);
      } })(ctx, { ...options, emitSurface: async () => {} });
    } };
  }
  return { surfaces, defineSecretCardTool: defineAnonymousCard, askThenReport, approvalToolHandler: bindApproval, notConfirmedResult };
}
