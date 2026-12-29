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
import { ApprovalExpired } from '../tool-approval.ts';

type Confirmation = Parameters<NonNullable<AgentToolScope['onConfirm']>>[0];
const display = (details: readonly SurfaceDetail[]) => details.map(({ label, value }) => ({
  label, value: typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? '',
}));
const callDescription = (description: string | undefined, warning: string | undefined) =>
  [description, warning].filter(Boolean).join(' ');
type OutsideSpec = { title: string; description?: string; warning?: string; details: readonly SurfaceDetail[];
  detailDisclosure?: Confirmation['detailDisclosure'] };

// Jini flags every long or multi-line string as code. Only a value named as code folds, so a caption,
// description or address is readable before the owner answers.
const CODE_WORD = /^(scripts?|code|commands?|expression|function|sql|css|javascript|js)$/i;
const namesCode = (label: string) => label.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|[^A-Za-z0-9]+/)
  .some(word => CODE_WORD.test(word));
const openText = ({ format, ...detail }: SurfaceDetail): SurfaceDetail => format === 'code' && typeof detail.value === 'string'
  && !namesCode(detail.label) ? detail : { ...detail, ...(format && { format }) };

/** Jini's card for one outside call. A call with arguments keeps Jini's code flag and closed argument list, so
 * script stays folded while recipients, message text and other values stay open. */
export const outsideCallCard = ({ title, description, warning, details, detailDisclosure }: OutsideSpec): Confirmation => ({
  title, description: callDescription(description, warning),
  ...(detailDisclosure ? { details: details.map(openText), detailDisclosure } : { details: display(details) }),
});
type ProposedServer = { id: string; url?: string; authMode?: string };
type SavedServer = (serverId: string) => Promise<{ url: string | null; authMode: string } | null | undefined>;

/** Renaming a saved server or switching it on or off keeps its address and sign-in, so it needs no card. */
async function sameConnection(proposed: ProposedServer, savedServer: SavedServer) {
  const saved = await savedServer(proposed.id);
  return saved != null && proposed.url?.trim() === saved.url && (proposed.authMode ?? saved.authMode) === saved.authMode;
}

export function askIntegrationOwner(ctx: Pick<ToolExecutionContext, 'principal' | 'signal'>, card: Confirmation, ownerId: string,
  confirm: AgentToolScope['onConfirm'], options?: ToolExecutionOptions) {
  if (!confirm || ctx.principal.id !== ownerId) throw new ToolInputError({ message: 'This action needs confirmation in the owning Jenzi window.' });
  return resolveApproval({ signal: ctx.signal, async askHuman() {
    try {
      return await confirm({ ...card, toolSignal: ctx.signal }) === 'confirm'
        ? { confirmed: true } : { confirmed: false, reason: 'declined' };
    } catch (error) {
      if (error instanceof ApprovalExpired) return { confirmed: false, reason: 'expired' };
      throw error;
    }
  } }, options);
}

/**
 * Bind Tovu's Jini confirmation ports to Jenzi's existing one-shot, owner-window card. A new server, a changed
 * address or sign-in, and a permanent delete get the card. Other saves go straight through after the owner check.
 */
export function integrationConfirmation(ownerId: string, scopeOf: (required: { runId: string }) => AgentToolScope | null,
  savedServer: SavedServer) {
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
      // A save that reaches this port only switches a saved server on or off or changes its tool ticks.
      if (spec.toolId === 'external_mcp_save') return { confirmed: true as const };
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
    let proposed: ProposedServer | undefined;
    const card = defineSecretCardTool({ ...spec, form(input) {
      const form = spec.form(input);
      if (form.fields.some(field => field.secret)) throw new ToolInputError({ message: 'Only no-sign-in integrations are supported.' });
      proposed = (input.prep as { save: ProposedServer }).save;
      return proposal = form;
    } }, options);
    return { ...card, handler: (deps: Parameters<typeof card.handler>[0]) => (ctx: ToolExecutionContext, options?: ToolExecutionOptions) => {
      return card.handler({ ...deps, askThenReport: async args => {
        if (!proposal || !proposed) throw new ToolInputError({ message: 'This connection has no prepared setup.' });
        const fields = proposal.fields.filter(field => field.value !== undefined);
        const values = Object.fromEntries(fields.map(field => [field.name, field.value]));
        const answer = await sameConnection(proposed, savedServer) ? { confirmed: true as const } : await ask(ctx, {
          title: proposal.title,
          description: 'Review this exact connection. The assistant can use the tools this server is allowed to share. '
            + 'To edit the fields yourself, open Add-ons → Integrations.',
          details: display([...(proposal.details ?? []), ...fields.map(field => ({ label: field.label, value: field.value }))]),
        }, options);
        if (ctx.signal.aborted) return (await args.handle({ status: 'abandoned' })).result;
        if (!answer.confirmed && answer.reason !== 'declined') return (await args.handle({ status: answer.reason })).result;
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
