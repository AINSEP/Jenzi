import { randomUUID } from 'node:crypto';
import { parse, serialize } from 'cookie';
import { sql } from 'kysely';
import { assertVersionedWrite } from '@jini-ai/core/optimistic-concurrency';
import { rejectRoute, RouteRefusalError } from '@jini-ai/core/errors/route-refusal';
import { defineJsonRoute, hostedJsonRoute, jsonResponse, ok, type JsonRouteSpec, type RateLimiter } from '@jini-ai/core/contracts/server';
import type { KyselyKernel } from '@jini-ai/db/kernel';
import { Argon2PasswordHasher, getEffectivePermissions, loadArgon2Binding, login, logout, NodeSessionTokens, seedIdentity, validatePasswordPolicy, validateSession } from '@jini-ai/user-management/server';
import { createIdentityTransactions, SqlPrincipalRepo, SqlUserRepo } from '@jini-ai/user-management/identity/repo';
import { SqlSessionRepo } from '@jini-ai/user-management/identity/repo.authentication';
import { SqlPolicyPermissionRepo, SqlPolicyRepo, SqlRoleRepo } from '@jini-ai/user-management/identity/repo.authorization';
import { SqlPrincipalPolicyRepo, SqlPrincipalRoleRepo, SqlRolePolicyRepo } from '@jini-ai/user-management/server/sql';
import { currentUserRoute, logoutRoute, passwordLoginRoute, type AuthRequest, type PasswordLoginRouteDeps } from '@jini-ai/user-management/admin-http/auth';

import { orFallbackSync } from '@jini-ai/core/errors/idioms';
import { createMember } from '@jini-ai/user-management/members/member-sign-in';
import { signInWithPassword } from '@jini-ai/user-management/members/password-auth';
import { activeMemberFromSession } from '@jini-ai/user-management/members/access-resolver';
import { SqlMemberRepo, SqlMemberTierRepo, SqlMemberSubscriptionRepo } from '@jini-ai/user-management/members/repo';
import { SqlMemberSessionRepo, SqlMagicLinkTokenRepo } from '@jini-ai/user-management/members/repo.sessions';
import { MemberValidationError, MemberConflictError, MemberAuthError } from '@jini-ai/user-management/members/types';

const ownerUsername = 'owner';
const clock = { nowMs: Date.now };
const idGen = { newId: randomUUID };
const sessionTtlMs = 12 * 60 * 60_000;

/** Tovu identity wiring, restricted to the single staff owner per Jenzi app. */
function bindIdentity(kernel: KyselyKernel<unknown>) {
  const transactions = createIdentityTransactions({ kernel });
  const versioned = { kernel, assertVersionedWrite };
  const assignments = { kernel, transactions };
  const repos = {
    transactions,
    principals: new SqlPrincipalRepo({ kernel, table: 'principals' }),
    users: new SqlUserRepo({ ...versioned, table: 'identity_users' }),
    sessions: new SqlSessionRepo({ kernel, table: 'sessions', keepStoredRevocation: () =>
      sql<string | null>`COALESCE(${sql.ref('sessions.revoked_at')}, ${sql.ref('excluded.revoked_at')})` }),
    roles: new SqlRoleRepo({ ...versioned, table: 'roles' }),
    policies: new SqlPolicyRepo({ ...versioned, table: 'policies' }),
    policyPermissions: new SqlPolicyPermissionRepo({ kernel, table: 'policy_permissions' }),
    rolePolicies: new SqlRolePolicyRepo({ ...assignments, tables: { rolePolicies: 'role_policies' } }),
    principalRoles: new SqlPrincipalRoleRepo({ ...assignments, tables: { principalRoles: 'principal_roles' } }),
    principalPolicies: new SqlPrincipalPolicyRepo({ ...assignments, tables: { principalPolicies: 'principal_policies' } }),
  };
  const hasher = new Argon2PasswordHasher({ loadBinding: loadArgon2Binding });
  return { repos, hasher, clock, idGen, tokens: new NodeSessionTokens({}) };
}

function memberDeps(kernel: KyselyKernel<unknown>, identity: ReturnType<typeof bindIdentity>) {
  const sqlDeps = { kernel, tables: { members: 'members', memberSessions: 'member_sessions', memberTiers: 'member_tiers',
    memberSubscriptions: 'member_subscriptions', memberMagicTokens: 'member_magic_tokens', memberConsents: 'member_consents',
    memberRevisions: 'member_revisions', memberExternalIdentities: 'member_external_identities' } };
  // Only password provisioning and sign-in are enabled. No mail or magic link flow is exposed.
  const noMail = () => { throw new Error('This app has no mail delivery.'); };
  return { clock, ids: idGen, members: new SqlMemberRepo(sqlDeps), passwordHasher: identity.hasher,
    sessions: new SqlMemberSessionRepo({ ...sqlDeps, keepStoredRevocation: () =>
      sql<string | null>`COALESCE(${sql.ref('member_sessions.revoked_at')}, ${sql.ref('excluded.revoked_at')})` }),
    tiers: new SqlMemberTierRepo(sqlDeps), subscriptions: new SqlMemberSubscriptionRepo(sqlDeps),
    magicLinks: new SqlMagicLinkTokenRepo(sqlDeps), principals: identity.repos.principals, credentialLifecycle: kernel,
    orFallbackSync, mailer: { capabilities: noMail, send: noMail, sendBatch: noMail } };
}

type AddedMember = { kernel: KyselyKernel<unknown>; identity: ReturnType<typeof bindIdentity>; workspaceId: string;
  callerPrincipalId: string; email: unknown; password: unknown };

/** The People screen's Add member, shared with the assistant: an owner-set password and no mail.
 * Returns why it was refused, or nothing when the member was added. */
async function addMember({ kernel, identity, workspaceId, callerPrincipalId, email, password }: AddedMember) {
  if (typeof email !== 'string' || typeof password !== 'string' || password.length > 512) {
    return { status: 400, error: 'Enter a member email and password.' };
  }
  try {
    await createMember({ deps: memberDeps(kernel, identity), input: { workspaceId, email } },
      { ownerProvisioning: { callerPrincipalId, repos: identity.repos, password } });
  } catch (error) {
    if (error instanceof MemberConflictError) return { status: 409, error: 'That email is already registered.' };
    if (error instanceof MemberValidationError) return { status: 400, error: error.message };
    throw error;
  }
}

/** What the assistant needs for one app's People: Jini's member tool ports and the screen's Add member. */
export function ownerPeople(kernel: KyselyKernel<unknown>, workspaceId: string) {
  const identity = bindIdentity(kernel);
  const deps = memberDeps(kernel, identity);
  const owner = async () => (await identity.repos.users.findByUsername({ workspaceId, username: ownerUsername }))?.principalId;
  const tools = (ownerId: string) => ({ workspaceId, clock, idGen, memberRepo: deps.members, memberTierRepo: deps.tiers,
    memberSubscriptionRepo: deps.subscriptions, memberSessionRepo: deps.sessions, magicLinkRepo: deps.magicLinks,
    principalRepo: deps.principals, mailer: deps.mailer, mailTransport: undefined,
    // Only Jini's list tool is bound here, so no sign-in link is ever requested.
    magicLinkPerEmailLimiter: { check: async () => ({ allowed: false as const, retryAfterSeconds: 0 }) },
    authorize: async (input: { workspaceId: string; principalId: string }) =>
      ({ allowed: input.workspaceId === workspaceId && input.principalId === ownerId, reason: 'This action requires the app owner.' }),
  });
  return {
    tools,
    async add(email: unknown, password: unknown) {
      const callerPrincipalId = await owner();
      // The screen needs the owner signed in, so an app without an owner has nobody to add members yet.
      if (!callerPrincipalId) return { status: 409, error: 'This app has no owner yet. The owner sets the first password in App Admin.' };
      return addMember({ kernel, identity, workspaceId, callerPrincipalId, email, password });
    },
  };
}

export function memberAccess(kernel: KyselyKernel<unknown>, workspaceId: string) {
  const deps = memberDeps(kernel, bindIdentity(kernel));
  return {
    async signIn(email: string, password: string) {
      try {
        const result = await signInWithPassword({ deps, input: { workspaceId, email, password } });
        return { token: result.rawSessionToken, expires: new Date(result.session.expiresAt) };
      } catch (error) {
        if (error instanceof MemberAuthError || error instanceof MemberValidationError) return null;
        throw error;
      }
    },
    current: (token?: string) => activeMemberFromSession({ deps: { workspaceId, memberSessionRepo: deps.sessions,
      memberRepo: deps.members, sessionToken: () => token, nowIso: () => new Date().toISOString() } }),
  };
}

type Host = Parameters<typeof hostedJsonRoute>[0]['host'];

/** The app's owner principal, once the owner has set a password. */
export async function appOwnerId(kernel: KyselyKernel<unknown>, workspaceId: string) {
  return (await bindIdentity(kernel).repos.users.findByUsername({ workspaceId, username: ownerUsername }))?.principalId;
}

/** Rebind Tovu's Jini password, me and logout specs to one app's private store and cookie. */
export function ownerRoutes({ workspaceId, kernel, host, writeHeader, clientAddress, limiter }: {
  workspaceId: string; kernel: KyselyKernel<unknown>; host: Host;
  writeHeader: (name: string, value: string) => void; clientAddress: string; limiter: RateLimiter;
}) {
  const deps = bindIdentity(kernel);
  const path = `/api/app-backend/${workspaceId}/admin`;
  const cookie = `jenzi_owner_${workspaceId}`;
  const set = (token: string, expires: Date) => {
    // The trusted shell's agent HTTP route shares this session. The cookie name remains per app.
    const header = serialize(cookie, token, { path: '/api', expires, httpOnly: true, secure: true, sameSite: 'strict' });
    writeHeader('Set-Cookie', header);
    return [header];
  };
  const user = () => deps.repos.users.findByUsername({ workspaceId, username: ownerUsername });
  const permissions = ({ principalId }: { principalId: string }) => getEffectivePermissions({ deps: deps.repos, input: { workspaceId, principalId } });
  function auth(request: Request): AuthRequest {
    const rawToken = parse(request.headers.get('cookie') ?? '')[cookie];
    return {
      clientKey: clientAddress, loopback: true,
      sessionOptions: () => ({ sessionTtlMs, ip: clientAddress, userAgent: request.headers.get('user-agent') ?? undefined }),
      rateLimit: { async check() {
        const verdict = await limiter.check({ key: `${workspaceId}:${clientAddress}` });
        return verdict.allowed ? { allowed: true, retryAfterSeconds: 0 } : verdict;
      } },
      async currentPrincipal() {
        if (!rawToken) return null;
        const result = await validateSession({ deps, input: { workspaceId, rawToken } });
        return result && (await permissions({ principalId: result.principal.id })).includes('*') ? result.principal : null;
      },
      async revokeSessions() { if (rawToken) await logout({ deps, input: { workspaceId, rawToken } }); },
      cookies: { replaceSession: ({ rawToken: token, expiresAtIso }) => set(token, new Date(expiresAtIso)),
        clearSessions: () => set('', new Date(0)) },
      noStore: () => writeHeader('Cache-Control', 'no-store'),
      retryAfter: seconds => writeHeader('Retry-After', String(seconds)),
      signedIn: () => {},
      localOwnerSignIn: { enabled: false, acceptsCapability: () => false, allowsRequest: () => false },
      redeemBootSession: async () => ({ kind: 'refused' }),
    };
  }
  function mount<I, O, D, C>(part: string, spec: JsonRouteSpec<I, O, D, C>, binding: D, authenticate?: (request: Request) => C) {
    return hostedJsonRoute<I, O, D, C>({ spec: { ...spec, path: `${path}/${part}`, maxBodyBytes: 8_192,
      ports: { ...spec.ports, ...(authenticate && { authenticate: ({ request }) => authenticate(request) }),
        onError: ({ error }) => { if (error instanceof RouteRefusalError) return jsonResponse(error.response); throw error; } },
    }, deps: binding, host });
  }
  const signIn: PasswordLoginRouteDeps['login'] = (required, options) => login({ deps, ...required }, options);
  const setup = defineJsonRoute({
    method: 'post', path: `${path}/setup`,
    parse: ({ body }) => ok({ value: typeof body === 'object' && body !== null && 'password' in body ? body.password : null }),
    async handle({ input }) {
      if (await user()) rejectRoute({ status: 409, error: 'This app already has an owner.' });
      if (typeof input !== 'string' || input.length > 512 || input.trim() === '') rejectRoute({ status: 400, error: 'Enter an owner password.' });
      const problem = validatePasswordPolicy({ password: input });
      if (problem) rejectRoute({ status: 400, error: problem });
      await seedIdentity({ deps, input: { workspaceId, ownerUsername, ownerPassword: input } });
      return ok({ value: { configured: true } });
    },
  });
  const memberRoutes = ['get', 'post'].map(method => {
    const spec = defineJsonRoute({
      method: method === 'get' ? 'get' : 'post', path: path + '/members',
      parse: ({ body }) => ok({ value: body }),
      async handle({ input, context }: { input: unknown; context?: Awaited<ReturnType<AuthRequest['currentPrincipal']>> }) {
        if (!context || context.kind !== 'user') rejectRoute({ status: 401, error: 'Sign in as the app owner.' });
        const members = memberDeps(kernel, deps);
        if (method === 'post') {
          const given = (input && typeof input === 'object' ? input : {}) as { email?: unknown; password?: unknown };
          const refused = await addMember({ kernel, identity: deps, workspaceId, callerPrincipalId: context.id,
            email: given.email, password: given.password });
          if (refused) rejectRoute(refused);
        }
        const emails: string[] = [];
        let cursor: string | null = null;
        do {
          const page = await members.members.list({ workspaceId }, { cursor });
          emails.push(...page.items.map(member => member.email));
          cursor = page.nextCursor;
        } while (cursor);
        return ok({ value: { emails } });
      },
    });
    return hostedJsonRoute({ spec: { ...spec, maxBodyBytes: 8192, ports: {
      authenticate: ({ request }) => auth(request).currentPrincipal(),
      onError: ({ error }) => { if (error instanceof RouteRefusalError) return jsonResponse(error.response); throw error; },
    } }, deps: {}, host });
  });
  const routes = [...memberRoutes, mount('login', passwordLoginRoute, { identityReady: Promise.resolve(), workspaceId, login: signIn, beginOwnerLogin: signIn }, auth),
    mount('logout', logoutRoute, { identityReady: Promise.resolve() }, auth),
    mount('me', currentUserRoute, { workspaceId, findUserByPrincipalId: input => deps.repos.users.findByPrincipalId(input),
      effectivePermissions: permissions, callerMayManageUserTrash: async () => false, canPublishToLive: () => false }, auth),
    mount('setup', setup, {}), mount('status', defineJsonRoute({ method: 'get', path: `${path}/status`,
      parse: () => ok({ value: {} }), handle: async () => ok({ value: { configured: Boolean(await user()) } }) }), {}),
  ];
  return { routes, currentOwner: (request: Request) => auth(request).currentPrincipal() };
}
