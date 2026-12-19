import { isDeepStrictEqual } from 'node:util';
import type { StoreFixtureHost } from './composition/slices/store-publishing.ts';
import { jsonErrorResponse, readJsonBody, sameOriginRefusal, type ServerRoute } from '@jini-ai/core/contracts/server';
import type { AssistantBridgeAppPort } from '@jini-ai/daemon/host';
import { toolCatalogRoutes, type DaemonRouteHost, type ToolCatalogSearchHit } from '@jini-ai/daemon/http';
import { browserGate, browserNamespace, browserObject, isBrowserGate, releaseRead, ainsepRun } from './ainsep-tools.ts';

type Authenticate = Parameters<AssistantBridgeAppPort['prepare']>[0]['authenticate'];
type ScopeFor = (input: { runId: string }) => { ainsep?: ReturnType<typeof ainsepRun> } | null | undefined;
const unknownBrowserTool = () => jsonErrorResponse({ error: {
  code: 'UNKNOWN_TOOL', message: 'This tool is not available in the selected browser. Search for the available browser tools.',
} });
// Keep explicit browser requests discoverable even when the two catalogs use different IDF weights.
const browserSearchAliases = new Map([
  ['google', 'ainsep.browser_open'],
  ['web search', 'ainsep.browser_open'],
  ['open the link', 'ainsep.browser_open'],
  ['screenshot tab', 'ainsep.browser_snapshot'],
]);
const browserId = (id: unknown): id is string => typeof id === 'string' && id.startsWith(browserNamespace);

/** Overlay AINSEP's run-local descriptors on Jini's immutable tool view. The
 * host bearer still selects the run, and execution still enters Jini's original
 * delegated route, with its run, origin, read-only and execution checks. */
export function withAinsepCatalog(route: ServerRoute, host: DaemonRouteHost, authenticate: Authenticate, scopeOf: ScopeFor): ServerRoute {
  const session = (request: Request) => {
    const decision = authenticate({ authorization: request.headers.get('authorization') ?? undefined });
    return decision.allowed ? scopeOf({ runId: decision.caller.runId })?.ainsep : undefined;
  };
  if (route.path === '/api/tools/:id' || route.path === '/api/tools/search') {
    const [search, describe] = toolCatalogRoutes({ host, deps: {
      async catalogFor({ request }) {
        return await session(request)?.catalog() ?? { search: () => [], describe: () => null };
      },
    } });
    return { ...route, async handler(args) {
      if (route.path === describe.path) {
        const id = args.params.id;
        if (isBrowserGate(id)) {
          return sameOriginRefusal({ request: args.request, origin: host.context })
            ?? jsonErrorResponse({ error: { code: 'NOT_FOUND', message: 'Tool not found.' } });
        }
        return browserId(id) ? describe.handler(args) : route.handler(args);
      }
      const base = await route.handler(args);
      if (!base.ok) return base;
      const { hits } = await base.json() as { hits: ToolCatalogSearchHit[] };
      const params = new URL(args.request.url).searchParams;
      const alias = browserSearchAliases.get(params.get('q')?.trim().toLowerCase() ?? '');
      const browserResponse = await search.handler(args);
      const browser = browserResponse.ok ? await browserResponse.json() as { hits: ToolCatalogSearchHit[] } : { hits: [] };
      const preferred = browser.hits.find(hit => hit.id === alias);
      const ranked = [...hits, ...browser.hits].filter(hit => !isBrowserGate(hit.id) && hit !== preferred)
        .sort((a, b) => b.score - a.score);
      if (preferred) ranked.unshift(preferred);
      const limit = Math.min(25, Number(params.get('limit') ?? 10));
      return Response.json({ hits: ranked.slice(0, limit) });
    } };
  }
  if (route.path !== '/api/delegated-tool-calls') return route;
  return { ...route, async handler(args) {
    const { request } = args;
    const parsed = await readJsonBody({ request }, { maxBytes: host.jsonBodyMaxBytes });
    if (!parsed.ok) return jsonErrorResponse({ error: parsed.error });
    const refused = sameOriginRefusal({ request, origin: host.context });
    if (refused) return refused;
    // Release runs have no generic browser, shell or delegated mutation path.
    let body = parsed.value;
    if (session(request)?.protectedRelease && (!browserObject(body) || !releaseRead(body.toolId))) return unknownBrowserTool();
    if (browserObject(body)) {
      const id = body.toolId;
      if (isBrowserGate(id)) return unknownBrowserTool();
      if (browserId(id)) {
        const decision = authenticate({ authorization: request.headers.get('authorization') ?? undefined });
        // A mismatched or malformed run id must reach Jini's own bearer/body gate.
        if (decision.allowed && body.runId === decision.caller.runId) {
          const tool = await scopeOf({ runId: decision.caller.runId })?.ainsep?.descriptor(id);
          if (!tool) return unknownBrowserTool();
          if (body.requireReadOnly === true && !tool.readOnly) return jsonErrorResponse({ error: {
            code: 'TOOL_OPERATION_DENIED', message: 'This browser tool is not read-only.',
          } });
          body = { ...body, toolId: tool.readOnly ? browserGate.read : browserGate.action,
            input: { id, arguments: body.input } };
        }
      }
    }
    const headers = new Headers(request.headers);
    headers.delete('content-length');
    const forwarded = new Request(request.url, { method: request.method, headers, signal: request.signal, body: JSON.stringify(body) });
    return route.handler({ ...args, request: forwarded });
  } };
}

/** A dedicated fixture session. Only the host's post-claim callback can reach the watched tab. */
export function protectedStoreBrowser(fixture: StoreFixtureHost): StoreFixtureHost & { run: ReturnType<typeof ainsepRun> } {
  const origin = new URL(fixture.origin);
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port || origin.origin !== fixture.origin) {
    throw new Error('Expected isolated fixture origin.');
  }
  const run = ainsepRun([], () => {}, 'protected-release');
  const inspect: StoreFixtureHost['inspect'] = async (scope, effect) => {
    const tab = await fixture.inspect(scope, effect);
    if (tab.origin !== origin.origin || !tab.tabId || !tab.pageRevision || tab.handoff || tab.appId !== scope.appId) {
      throw new Error('Release tab changed.');
    }
    return tab;
  };
  const browser: StoreFixtureHost['browser'] = async (plan, receipt) => {
    const { effect, state, build, tab } = plan;
    const scope = { appId: state.appId, store: state.store };
    if ((effect !== 'manual' && effect !== 'group') || effect !== receipt.effect ||
        !isDeepStrictEqual(tab, await inspect(scope, effect)) ||
        !isDeepStrictEqual(build, await fixture.build(scope))) throw new Error('Release preflight changed.');
    await fixture.browser(plan, receipt);
  };
  return { ...fixture, run, inspect, browser };
}
