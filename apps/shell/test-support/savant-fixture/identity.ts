// Test-only identity registry for the synthetic Linked Board slice.
// The host derives scope and capabilities from here, never from a request body.

export type FixtureCapability = 'board:read' | 'board:write';

export type FixturePrincipal = {
  token: string;
  id: string;
  app: string;
  environment: string;
  capabilities: readonly FixtureCapability[];
};

export type ScopeContext = {
  app: string;
  environment: string;
  principal: string;
  capabilities: ReadonlySet<FixtureCapability>;
};

export type ScopeTarget = { app: string; environment: string; principal: string };

export type FixtureIdentityRegistry = {
  authenticate(token: unknown): FixturePrincipal | null;
  scopeFor(principal: FixturePrincipal): ScopeContext;
};

/** One readable key for the fixture's scoped rows. */
export function scopeKey(scope: ScopeTarget): string {
  return [scope.app, scope.environment, scope.principal].join('/');
}

export function createIdentityRegistry(principals: readonly FixturePrincipal[]): FixtureIdentityRegistry {
  const byToken = new Map(principals.map(principal => [principal.token, principal]));
  return {
    authenticate(token) {
      return typeof token === 'string' ? byToken.get(token) ?? null : null;
    },
    scopeFor(principal) {
      return {
        app: principal.app, environment: principal.environment, principal: principal.id,
        capabilities: new Set(principal.capabilities),
      };
    },
  };
}
