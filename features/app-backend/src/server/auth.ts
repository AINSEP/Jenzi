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

type Host = Parameters<typeof hostedJsonRoute>[0]['host'];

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
  const routes = [mount('login', passwordLoginRoute, { identityReady: Promise.resolve(), workspaceId, login: signIn, beginOwnerLogin: signIn }, auth),
    mount('logout', logoutRoute, { identityReady: Promise.resolve() }, auth),
    mount('me', currentUserRoute, { workspaceId, findUserByPrincipalId: input => deps.repos.users.findByPrincipalId(input),
      effectivePermissions: permissions, callerMayManageUserTrash: async () => false, canPublishToLive: () => false }, auth),
    mount('setup', setup, {}), mount('status', defineJsonRoute({ method: 'get', path: `${path}/status`,
      parse: () => ok({ value: {} }), handle: async () => ok({ value: { configured: Boolean(await user()) } }) }), {}),
  ];
  return { routes, currentOwner: (request: Request) => auth(request).currentPrincipal() };
}
