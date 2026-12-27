import { buildEntriesRegistrations, entriesAgentToolCatalog, entriesDerivedRisk } from '@jini-ai/cms/entries';
import { NEUTRAL_HOST_READ_VOCABULARY, ToolInputError, type ToolApprovalDecision, type ToolHandler, type ToolRegistration } from '@jini-ai/core';
import { buildDomainRegistrations, humanConfirmedHandler, indexCatalogById, requireInputRecord } from '@jini-ai/core/registration-kit';
import { membersAgentToolCatalog } from '@jini-ai/user-management/members/agent-tools';
import { buildMembersRegistrations, membersDerivedRisk } from '@jini-ai/user-management/members/tool-registrations';
import type { ownerPeople } from './auth.ts';
import type { bindEntries } from './entries.ts';

/** One approval-card row per record field, so the person approving reads names and values, not the
 * stored wrapper. Anything that is not just that wrapper is shown whole: the card never drops input. */
function newFieldDetails(fieldsJson: unknown): { label: string; value: string }[] {
  const { ext, ...outside } = fieldsJson as { ext?: { site?: Record<string, unknown> } };
  const { site, ...beside } = ext ?? {};
  const fields = Object.entries(site ?? {});
  if (!fields.length || Object.keys(outside).length || Object.keys(beside).length) {
    return [{ label: 'New fields', value: JSON.stringify(fieldsJson) }];
  }
  return fields.map(([name, value]) => ({ label: `New ${name}`,
    value: typeof value === 'string' ? value : JSON.stringify(value) }));
}

export type OwnerEntriesAccess = <T>(run: (ownerId: string, deps: ReturnType<typeof bindEntries>['deps'],
  people: ReturnType<typeof ownerPeople>) => Promise<T>) => Promise<T>;
type Card = { title: string; description: string; details: { label: string; value: string }[] };
type Scope = { appId?: string; entries: (appId: string) => OwnerEntriesAccess;
  onConfirm?: (card: Card) => Promise<'confirm' | 'deny'>; onToolActivity?: () => void };
const appIdProperty = { type: 'string', description: 'App ID from apps.list. Required in main chat. An app chat defaults to its own app.' };

// Jenzi has separate publish and unpublish handlers with owner confirmation.
const ownerEntryTools = entriesAgentToolCatalog.filter(tool => tool.name !== 'collection_entry_set_visibility');

const entryTools = ownerEntryTools.map(tool => {
  if (tool.name === 'collections_entry_update') return { ...tool, inputExample: { id: 'entry-example', expectedVersion: 1, title: 'Updated example' } };
  if (tool.name === 'collections_entry_publish' || tool.name === 'collections_entry_unpublish') {
    return { ...tool, inputExample: { id: 'entry-example', expectedVersion: 1 } };
  }
  if (tool.name !== 'collections_entry_create' || !tool.inputSchema) return tool;
  const { bodyJson: _unsupported, ...properties } = tool.inputSchema.properties as Record<string, unknown>;
  return { ...tool, inputSchema: { ...tool.inputSchema, properties }, inputExample: { type: 'article', slug: 'example', title: 'Example' } };
});
// Jini's member tools, in the People screen's terms: it lists members and adds one with an owner-set password.
const peopleText: Record<string, string> = {
  members_list: `List the members who can sign in to one app (App Admin, People).
Use when: Reading who the app’s members are.
Don't use when: Adding a member (use members_create).
Arguments: appId (optional in an app chat), and optional limit and cursor.
Returns: {members} with id, email, status and dates. Passwords are never returned.
Side effects: None.
Fails when: The app has no local backend (workspace.backend_enable).
Keywords: people, users, members, accounts. Example requests: "Who can sign in to this app?"`,
  members_create: `Add a member who can sign in to one app (App Admin, People).
Use when: The owner asks to add a member and has given their email and password.
Don't use when: Only listing members (use members_list).
Arguments: email, password (the one the owner gave; never invent one), and optional appId.
Returns: {added} with the email.
Side effects: Creates an active member with that password. Sends no mail.
Fails when: The app has no owner yet, the email is already registered, or the password is too weak.
Keywords: add member, new user, create account. Example requests: "Add sam@example.test as a member."`,
};
const peopleTools = membersAgentToolCatalog.filter(tool => tool.name in peopleText).map(tool => ({ ...tool,
  description: peopleText[tool.name]!,
  ...(tool.name === 'members_create' && {
    inputExample: { email: 'reader@example.test', password: 'the password the owner gave' },
    inputSchema: { type: 'object', additionalProperties: false, required: ['email', 'password'],
      properties: { email: { type: 'string' }, password: { type: 'string', maxLength: 512 } } },
  }),
}));
const withApp = <T extends { inputSchema?: object }>(tools: readonly T[]) => tools.map(tool => ({ ...tool, inputSchema: {
  ...tool.inputSchema, properties: { ...(tool.inputSchema as { properties?: Record<string, unknown> }).properties, appId: appIdProperty },
} }));
const peopleCatalog = withApp(peopleTools);
export const appEntryToolCatalog = [...withApp(entryTools), ...peopleCatalog];

/** Tovu's packaged entry registrations with Jenzi's app selection and live-action confirmation ports. */
export function appEntryRegistrations(scopeOf: (runId: string) => Scope | undefined, hostPrincipalId: string): ToolRegistration[] {
  // Every chat may use these tools. An app chat already has its app; main chat names one.
  function scope(ctx: Parameters<ToolHandler>[0]) {
    const active = scopeOf(ctx.run.id);
    if (ctx.principal.id !== hostPrincipalId || !active) throw new ToolInputError({ message: 'No active Jenzi chat.' });
    const { appId: named, ...input } = requireInputRecord({ input: ctx.input });
    const appId = named ?? active.appId;
    if (typeof appId !== 'string') throw new ToolInputError({ message: 'Choose an app. Pass appId from apps.list.' });
    return { ...active, entries: active.entries(appId), input };
  }
  function invoke(tool: string, expectedOwner?: string): ToolHandler {
    return (ctx, options) => {
      const active = scope(ctx);
      active.onToolActivity?.();
      return active.entries(async (ownerId, deps) => {
        ctx.signal.throwIfAborted();
        if (expectedOwner && ownerId !== expectedOwner) throw new ToolInputError({ message: 'The app owner changed. Request a new confirmation.' });
        const registration = buildEntriesRegistrations(deps).find(({ descriptor }) => descriptor.id === tool)!;
        const principal = { ...ctx.principal, id: ownerId };
        if (await registration.policy.authorize({ ...ctx, principal, tool: registration.descriptor }) !== 'allow') {
          throw new ToolInputError({ message: 'This action requires the app owner.' });
        }
        return registration.handler({ ...ctx, principal, input: active.input }, options);
      });
    };
  }
  function live(tool: string, action: 'update' | 'publish' | 'unpublish'): ToolHandler {
    return humanConfirmedHandler({
      async prepare({ ctx }) {
        const active = scope(ctx);
        const { id, expectedVersion } = active.input;
        if (typeof id !== 'string' || typeof expectedVersion !== 'number') throw new ToolInputError({ message: 'Choose a record and its current version.' });
        return active.entries(async (ownerId, { entryRepo, workspaceId }) => {
          const entry = await entryRepo.findById({ workspaceId, id });
          if (!entry) throw new ToolInputError({ message: 'Record not found in this app.' });
          if (entry.version !== expectedVersion) throw new ToolInputError({ message: 'This record has changed. Read it again before saving.' });
          return { workspaceId, ownerId, entry };
        });
      },
      async askHuman({ ctx, prepared: { entry, workspaceId } }, options) {
        if (action === 'update' && entry.status !== 'published') return { confirmed: true };
        const { onConfirm, input } = scope(ctx);
        if (!onConfirm) return { confirmed: false, result: { approved: false } };
        const title = action === 'update' ? 'Save changes to this published record?' : `${action === 'publish' ? 'Publish' : 'Unpublish'} this record?`;
        const details = [{ label: 'Record', value: entry.title }, { label: 'App', value: workspaceId }];
        if (action === 'update' && typeof input.title === 'string') details.push({ label: 'New title', value: input.title });
        if (action === 'update' && input.fieldsJson) details.push(...newFieldDetails(input.fieldsJson));
        options?.onApprovalStateChange?.({ pending: true });
        let decision: ToolApprovalDecision = 'abandoned';
        try {
          const confirmed = await onConfirm({ title, description: 'This changes the live version of the selected app’s record.', details }) === 'confirm';
          decision = confirmed ? 'approved' : 'declined';
          return confirmed ? { confirmed: true } : { confirmed: false, result: { approved: false } };
        } finally { options?.onApprovalStateChange?.({ pending: false, decision }); }
      },
      run: ({ ctx, prepared }, options) => invoke(tool, prepared.ownerId)(ctx, options),
    });
  }
  const listMembers: ToolHandler = (ctx, options) => {
    const active = scope(ctx);
    active.onToolActivity?.();
    return active.entries(async (ownerId, _deps, people) => {
      ctx.signal.throwIfAborted();
      const registration = buildMembersRegistrations({ ...people.tools(ownerId), catalog: membersAgentToolCatalog,
        hostReads: NEUTRAL_HOST_READ_VOCABULARY }).find(({ descriptor }) => descriptor.id === 'members_list')!;
      return registration.handler({ ...ctx, principal: { ...ctx.principal, id: ownerId }, input: active.input }, options);
    });
  };
  const addMember: ToolHandler = ctx => {
    const active = scope(ctx);
    active.onToolActivity?.();
    return active.entries(async (_ownerId, _deps, people) => {
      ctx.signal.throwIfAborted();
      const refused = await people.add(active.input.email, active.input.password);
      if (refused) throw new ToolInputError({ message: refused.error });
      return { added: active.input.email };
    });
  };
  const people = buildDomainRegistrations({ domain: 'members', catalogModule: '@jini-ai/user-management/members/agent-tools',
    catalog: indexCatalogById({ catalog: peopleCatalog }), derivedRisk: membersDerivedRisk,
    handlers: { members_list: listMembers, members_create: addMember },
  });
  return [...people, ...buildDomainRegistrations({ domain: 'entries', catalogModule: '@jini-ai/cms/entries',
    catalog: indexCatalogById({ catalog: withApp(entryTools) }), derivedRisk: entriesDerivedRisk,
    handlers: {
      collections_entry_list: invoke('collections_entry_list'),
      collections_entry_create: invoke('collections_entry_create'),
      collections_entry_update: live('collections_entry_update', 'update'),
      collections_entry_publish: live('collections_entry_publish', 'publish'),
      collections_entry_unpublish: live('collections_entry_unpublish', 'unpublish'),
    },
  })].map((registration): ToolRegistration => ({ ...registration, policy: { authorize: ({ principal, run }) =>
    principal.id === hostPrincipalId && scopeOf(run.id) ? 'allow' : 'deny' } }));
}
