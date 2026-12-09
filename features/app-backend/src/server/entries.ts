import { createHash, randomUUID } from 'node:crypto';
import { contentTypeListRoute } from '@jini-ai/cms/admin-http/routes/content-types/list';
import { entryCreateRoute } from '@jini-ai/cms/admin-http/routes/entries/create';
import { entryLifecycleRoute } from '@jini-ai/cms/admin-http/routes/entries/lifecycle';
import { entryListRoute } from '@jini-ai/cms/admin-http/routes/entries/list';
import { entryUpdateRoute } from '@jini-ai/cms/admin-http/routes/entries/update';
import { SqlContentTypeRepo } from '@jini-ai/cms/content-types/sql';
import { SqlEntryRepo } from '@jini-ai/cms/entries/sql';
import type { OutboxPort } from '@jini-ai/core/contracts/events';
import { hostedJsonRoute, jsonResponse, type JsonRouteSpec } from '@jini-ai/core/contracts/server';
import { rejectRoute, RouteRefusalError } from '@jini-ai/core/errors/route-refusal';
import { jsonScalarEquals, jsonSortKey, type KyselyKernel } from '@jini-ai/db/kernel';
import type { AuthPrincipal } from '@jini-ai/user-management/admin-http/auth';

export const collectionKey = 'records';
type Host = Parameters<typeof hostedJsonRoute>[0]['host'];
type Binding = Readonly<Record<string, string | number>>;
type Approvals = { mint(input: { binding: Binding; summary: string }): { token: string };
  redeem(input: { binding: Binding; token: string }): { ok: boolean } };
type Owner = { id: string; kind: 'user' };
type CollectionsContext = NonNullable<Parameters<typeof entryListRoute.handle>[0]['context']>;

/** Shared Jini domain ports for the opted-in app's HTTP and agent surfaces. */
export function bindEntries({ workspaceId, kernel, outbox, ownerId }: {
  workspaceId: string; kernel: KyselyKernel<unknown>; outbox: OutboxPort; ownerId: () => string | undefined;
}) {
  const contentTypeRepo = new SqlContentTypeRepo({ kernel,
    tables: { contentTypes: 'content_types', revisions: 'content_type_revisions' }, declaredOwners: {} });
  const entryRepo = new SqlEntryRepo({ kernel, tables: { entries: 'entries', revisions: 'entry_revisions' },
    json: { scalarEquals: args => jsonScalarEquals({ ...args, dialect: kernel.dialect }),
      sortKey: args => jsonSortKey({ ...args, dialect: kernel.dialect }) },
    onWriteSettled: () => {}, // No derived cache or subscribers in the local store.
  });
  const deps = { workspaceId, contentTypeRepo, entryRepo, outbox, clock: { nowMs: Date.now }, idGen: { newId: randomUUID },
    async authorize(input: { workspaceId: string; principalId: string; permission: string }) {
      return { allowed: input.workspaceId === workspaceId && input.principalId === ownerId() && collectionPermission(input.permission),
        reason: 'This action requires the app owner.' };
    },
    drainOutbox: async () => {}, // The Jini outbox retains events. This host has no delivery consumers yet.
    outwardErrorMessage: ({ error }: { error: Error }) => error.message,
  };

  async function seed() {
    if (await contentTypeRepo.findByKey({ workspaceId, key: collectionKey })) return;
    await kernel.transaction(async () => {
      if (await contentTypeRepo.findByKey({ workspaceId, key: collectionKey })) return;
      await contentTypeRepo.save({ workspaceId, key: collectionKey, label: 'Records', status: 'active', version: 1,
        fields: [{ name: 'quantity', kind: 'integer', required: true, queryable: false }] });
    });
  }
  return { deps, seed };
}

const collectionPermission = (permission: string) => permission === 'admin.collections.read' || permission === 'admin.collections.manage';

/** Tovu's Collections route specs, bound to the opted-in app's SQL kernel. */
export function entryRoutes({ workspaceId, kernel, outbox, host, currentOwner, approvals }: {
  workspaceId: string; kernel: KyselyKernel<unknown>; outbox: OutboxPort; host: Host;
  currentOwner: (request: Request) => Promise<AuthPrincipal | null>; approvals: Approvals;
}) {
  const path = `/api/app-backend/${workspaceId}/admin`;
  let authenticatedOwner: Owner | undefined;
  const { deps, seed } = bindEntries({ workspaceId, kernel, outbox, ownerId: () => authenticatedOwner?.id });
  const { entryRepo } = deps;

  function mount<I, O, D>(suffix: string, spec: JsonRouteSpec<I, O, D, CollectionsContext>, binding: D) {
    return hostedJsonRoute({ spec: { ...spec, path: path + suffix, maxBodyBytes: 64_000,
      ports: {
        async authenticate({ request }) {
          const principal = await currentOwner(request);
          if (!principal || principal.kind !== 'user') rejectRoute({ status: 401, error: 'Sign in as the app owner.' });
          await seed();
          return authenticatedOwner = { id: principal.id, kind: 'user' };
        },
        authorize({ context, permission }) {
          if (!context || !collectionPermission(permission)) rejectRoute({ status: 403, error: 'Not allowed for this app.' });
        },
        onError: ({ error }) => { if (error instanceof RouteRefusalError) return jsonResponse(error.response); throw error; },
      },
    }, deps: binding, host });
  }

  // Exact command/version/app/owner binding. The ordinary Jini CAS still checks the version after approval.
  function requireApproval({ id, principalId, action, body, token }: {
    id: string; principalId: string; action: string; body: Record<string, unknown>; token: unknown;
  }) {
    const binding = { appId: workspaceId, principalId, entryId: id, action,
      content: createHash('sha256').update(JSON.stringify(body)).digest('hex') };
    if (typeof token === 'string') {
      if (approvals.redeem({ token, binding }).ok) return;
      rejectRoute({ status: 409, code: 'APPROVAL_EXPIRED', error: 'This change needs fresh owner approval.' });
    }
    const summary = action === 'update' ? 'Save changes to this published record?' : `${action === 'publish' ? 'Publish' : 'Unpublish'} this record?`;
    const approval = approvals.mint({ binding, summary });
    throw new RouteRefusalError({ status: 409, body: { error: summary, code: 'APPROVAL_REQUIRED', token: approval.token } });
  }

  // Bind the existing CMS write specs. The scalar collection does not expose a rich-text body.
  const create = { ...entryCreateRoute, handle(args: Parameters<typeof entryCreateRoute.handle>[0], options?: Parameters<typeof entryCreateRoute.handle>[1]) {
    const { bodyJson: _unsupported, ...body } = args.input.body;
    return entryCreateRoute.handle({ ...args, input: { body } }, options);
  } };
  function guardWrite(spec: typeof entryUpdateRoute | typeof entryLifecycleRoute, lifecycle: boolean) {
    return { ...spec, async handle(args: Parameters<typeof spec.handle>[0], options?: Parameters<typeof spec.handle>[1]) {
      const { bodyJson: _unsupported, confirmationToken: token, ...body } = args.input.body;
      const id = args.input.id;
      if (!args.context) rejectRoute({ status: 401, error: 'Sign in as the app owner.' });
      const entry = await entryRepo.findById({ workspaceId, id });
      if (!entry) rejectRoute({ status: 404, error: 'Record not found.' });
      if (typeof body.expectedVersion === 'number' && entry.version !== body.expectedVersion) {
        rejectRoute({ status: 409, code: 'VERSION_CONFLICT', error: 'This record has changed. Reload it before saving.' });
      }
      const action = lifecycle ? body.op : 'update';
      if (typeof body.expectedVersion === 'number' &&
          ((action === 'update' && entry.status === 'published') || (lifecycle && (action === 'publish' || action === 'unpublish')))) {
        requireApproval({ id, principalId: args.context.id, action, body, token });
      }
      return spec.handle({ ...args, input: { id, body } }, options);
    } };
  }
  return [mount('/content-types', contentTypeListRoute, deps), mount('/entries', entryListRoute, deps), mount('/entries', create, deps),
    mount('/entries/:id', guardWrite(entryUpdateRoute, false), deps),
    mount('/entries/:id/lifecycle', guardWrite(entryLifecycleRoute, true), deps)];
}
