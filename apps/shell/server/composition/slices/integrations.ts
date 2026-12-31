import { dispatchTiming } from '../call-timings.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  integrationsClock, integrationsWorkspaceId, McpEndpointUnavailable, mcpSignInErrorClasses, mcpSignInMessage, newMcpSignInBinding,
  renderMcpSignInPage, type openIntegrationsStore, type bindMcpFederation,
} from '@jenzi/integrations';
import { integrationsToolRegistrations } from '@jenzi/integrations/tools';
import { externalMcpListRoute } from '@jini-ai/cms/admin-http/routes/external-mcp/list';
import { externalMcpPutRoute } from '@jini-ai/cms/admin-http/routes/external-mcp/put';
import { externalMcpDeleteRoute } from '@jini-ai/cms/admin-http/routes/external-mcp/delete';
import { externalMcpProbeRoute } from '@jini-ai/cms/admin-http/routes/external-mcp/probe';
import { externalMcpAdmissionsRoute } from '@jini-ai/cms/admin-http/routes/external-mcp/admissions';
import { externalMcpBrowserSignInRoute, externalMcpOAuthConnectRoute, externalMcpOAuthPollRoute } from '@jini-ai/cms/admin-http/routes/external-mcp/oauth';
import { externalMcpErrorStatus } from '@jini-ai/cms/admin-http/routes/external-mcp/route-helpers';
import { externalMcpOAuthCallbackRoute } from '@jini-ai/cms/public-http/routes/external-mcp/oauth-callback';
import { EXTERNAL_MCP_OAUTH_CALLBACK_PATH, externalMcpOAuthCallbackUrl } from '@jini-ai/cms/public-http/routes/external-mcp/oauth-callback-url';
import { JINI_REQUEST_FACTS } from '@jini-ai/core/contracts/site/request-facts';
import { hostedJsonRoute, isRouteReply, jsonErrorResponse, jsonResponse, ok, recordRouteIncident, type JsonRouteSpec } from '@jini-ai/core/contracts/server';
import { rejectRoute, RouteRefusalError } from '@jini-ai/core/errors/route-refusal';
import { ToolAccessLoweringError } from '@jini-ai/core/tool-access-change';
import { createNodeDispatcher, sendWebResponse } from '@jini-ai/http-kit/node-bridge';
import { createMemoryCounterStore, createRateLimiter } from '@jini-ai/http-kit/rate-limit';
import { describeExternalMcpOwnership } from '@jini-ai/mcp/external/built-in-connections';
import { ExternalMcpSecretStoreUnconfiguredError, ExternalMcpValidationError } from '@jini-ai/mcp/federation/hosted';
import type { ShellObservability } from '../observability.ts';
import { integrationConfirmation } from '../integration-confirmation.ts';
import { routeHost } from '../../daemon-http.ts';
import { isMcpSignInPath, isMcpSignInReturnPath } from '../../mcp-sign-in-paths.ts';

export { integrationToolCatalog } from '@jenzi/integrations/tools';

export function bindIntegrations({ origin, ownerId, observability, store, federation }: {
  origin: string; ownerId: string; observability: ShellObservability;
  store: ReturnType<typeof openIntegrationsStore>; federation: ReturnType<typeof bindMcpFederation>;
}) {
  const { reporter, outbound } = observability;
  const dispatcher = createNodeDispatcher({}, { reporter });
  const expectedHost = new URL(origin).host;
  const daemonHost = routeHost(() => Number(new URL(origin).port), reporter);
  const host = { ...daemonHost, context: { ...daemonHost.context, errors: { reporter, observability: outbound } } };
  const workspaceId = integrationsWorkspaceId;
  const describeOwnership = <T extends { serverId: string }>({ server }: { server: T }) =>
    describeExternalMcpOwnership({ server, ids: [] });
  const limiter = createRateLimiter({ profile: { windowSeconds: 60, max: 10, burst: 2 },
    clock: integrationsClock, store: createMemoryCounterStore({}) });

  function mount<I, O, D>(spec: JsonRouteSpec<I, O, D, { id: string }>, deps: D) {
    dispatcher.server.route(hostedJsonRoute({ spec: { ...spec, ports: {
      workspace: ({ raw }) => {
        if (raw.params.workspaceId !== workspaceId) rejectRoute({ status: 404, error: 'Workspace not found.' });
      },
      authenticate: () => ({ id: ownerId }),
      authorize: ({ context, permission }) => {
        if (context?.id !== ownerId || permission !== 'admin.integrations.manage') {
          rejectRoute({ status: 403, error: 'Integration access not allowed.' });
        }
      },
      onError: ({ error }) => error instanceof RouteRefusalError ? jsonResponse(error.response)
        : jsonErrorResponse({ error: recordRouteIncident({ error, reporter, step: 'Manage local integrations',
          message: 'Jenzi could not finish this Integrations request. Try again.' }) }),
    } }, deps, host }));
  }
  mount(externalMcpListRoute, { workspaceId, listServers: store.list, describeOwnership });
  mount(externalMcpPutRoute, { workspaceId, describeOwnership,
    async saveServer(input) {
      try { return await store.save(input); }
      catch (error) {
        if (error instanceof McpEndpointUnavailable) rejectRoute({ status: 502, code: 'MCP_UNREACHABLE', error: error.message });
        throw error;
      }
    },
    notifyRosterChanged: federation.notify,
    isToolAccessLoweringError: (input): input is { err: ToolAccessLoweringError } => input.err instanceof ToolAccessLoweringError,
    isValidationError: (input): input is { err: ExternalMcpValidationError } => input.err instanceof ExternalMcpValidationError,
    isSecretStoreUnconfiguredError: (input): input is { err: ExternalMcpSecretStoreUnconfiguredError } =>
      input.err instanceof ExternalMcpSecretStoreUnconfiguredError,
  });
  async function deleteServer(input: { workspaceId: string; serverId: string }) {
    const removed = await store.delete(input);
    if (removed) await federation.notify({ lowered: { serverIds: [input.serverId] } });
    return removed;
  }
  mount(externalMcpDeleteRoute, { workspaceId, isBuiltInServer: () => false,
    deleteServer: store.delete, notifyRosterChanged: federation.notify });
  mount(externalMcpAdmissionsRoute, { readAdmissions: federation.admissions });
  mount({ ...externalMcpProbeRoute, async handle(input, options) {
    // As with Skills, Jini 0.7.8's Node adapter sends RouteReply as plain JSON.
    const result = await externalMcpProbeRoute.handle(input, options);
    if (!result.ok || !isRouteReply(result)) return result;
    const { status, body } = result.value;
    if (status !== 200) throw new RouteRefusalError({ status, body });
    return ok({ value: body });
  } }, { async probe(input: { serverId: string }) {
    const limit = await limiter.check({ key: workspaceId });
    if (!limit.allowed) return { ok: false as const, status: 429, body: { error: 'Too many probe attempts.' } };
    return federation.probe(input);
  } });

  // Jini's sign-in routes: the settings buttons, the link a browser opens, and the provider's return.
  const { signIn } = store;
  const callbackUrl = ({ serverId }: { serverId: string }) => externalMcpOAuthCallbackUrl({ origin, serverId });
  async function answered<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      const reply = externalMcpErrorStatus({ error, deps: mcpSignInErrorClasses }, { reporter });
      // The person gets the sentence written for them; the reporter above keeps the technical detail.
      const action = error instanceof mcpSignInErrorClasses.oauth ? error.operatorAction : undefined;
      if (reply) throw new RouteRefusalError(action ? { ...reply, body: { ...(reply.body as Record<string, unknown>), error: action } } : reply);
      throw error;
    }
  }
  const noShared = () => new RouteRefusalError({ status: 400, body: { error: 'Shared sign-in is not available.' } });
  mount(externalMcpOAuthConnectRoute, { callbackUrl, invalidDestination: noShared,
    requireSharedSession() { throw noShared(); },
    beginConnect: input => answered(() => signIn.beginConnect(input)) });
  mount(externalMcpOAuthPollRoute, { pollDeviceAuthorization: input => answered(() => signIn.pollDeviceAuthorization(input)) });

  const cookieName = 'jenzi_mcp_binding_' + new URL(origin).port;
  const bindingCookie = (value: string, seconds: number) =>
    `${cookieName}=${value}; Path=${EXTERNAL_MCP_OAUTH_CALLBACK_PATH}; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;
  const signInFailed = (status: number, reason: 'exchange_failed' | 'server_unknown') =>
    new Response(renderMcpSignInPage({ ok: false, reason, messageType: mcpSignInMessage }),
      { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  dispatcher.server.route({ method: 'GET', path: '/api/admin/v1/workspaces/:workspaceId/mcp-servers/:serverId/oauth/sign-in',
    handler: async ({ params }) => {
      if (params.workspaceId !== workspaceId) return signInFailed(404, 'server_unknown');
      try {
        return await externalMcpBrowserSignInRoute.handle({
          raw: { params, query: {}, body: undefined }, context: { id: ownerId }, authorize: async () => {},
          deps: { callbackUrl, makeBinding: newMcpSignInBinding, beginConnect: input => signIn.beginConnect(input),
            bindingCookie: ({ browserBinding }) => bindingCookie(browserBinding, 600),
            deviceSignInRefusal: { error: 'This server signs in with a code. Choose Connect in Jenzi.', code: 'MCP_DEVICE_SIGN_IN_REQUIRED' } },
        });
      } catch (error) {
        reporter.record({ error, step: 'Start MCP sign-in', operation: 'jenzi.integrations' });
        return signInFailed(400, 'exchange_failed');
      }
    } });
  const returned = externalMcpOAuthCallbackRoute({
    messageType: mcpSignInMessage, oauth: signIn, renderPage: renderMcpSignInPage, publicOrigin: () => origin,
    callbackLimiter: createRateLimiter({ profile: { windowSeconds: 60, max: 30, burst: 5 },
      clock: integrationsClock, store: createMemoryCounterStore({}) }),
    readBrowserBinding: ({ cookieHeader }) =>
      new RegExp(`(?:^|;\\s*)${cookieName}=([A-Za-z0-9_-]{43})(?:;|$)`).exec(cookieHeader ?? '')?.[1] ?? '',
    clearedBrowserBindingCookie: () => bindingCookie('', 0),
    // The sign-in service reloads the server's tools itself once the token is saved.
    notifyRosterChanged: async () => {},
    isOAuthError: (error): error is InstanceType<typeof mcpSignInErrorClasses.oauth> => error instanceof mcpSignInErrorClasses.oauth,
    isUnknownServerError: error => error instanceof ExternalMcpValidationError,
    reportCallbackFailure: ({ error }) => reporter.record({ error, step: 'Finish MCP sign-in', operation: 'jenzi.integrations' }),
  });
  dispatcher.server.route({ ...returned, handler: context => returned.handler({ ...context, locals: { [JINI_REQUEST_FACTS]: {
    clientAddress: 'local', servingProtocol: 'http', secure: false, query: Object.fromEntries(new URL(context.request.url).searchParams),
  } } }) });
  return {
    registrations(scopeOf: Parameters<typeof integrationConfirmation>[1]) {
      const approvals = integrationConfirmation(ownerId, scopeOf,
        serverId => store.repo.findByServerId({ workspaceId, serverId }));
      return integrationsToolRegistrations({ store, federation, origin, ownerId, approvals, surfaces: approvals.surfaces, deleteServer,
        createProbeLimiter: () => limiter });
    },
    matches: (path: string) => /^\/api\/admin\/v1\/workspaces\/[^/]+\/mcp-servers(?:\/|$)/.test(path) || isMcpSignInReturnPath(path),
    handle(incoming: IncomingMessage, out: ServerResponse) {
      const headers = incoming.headers;
      const path = (incoming.url ?? '').split('?', 1)[0]!;
      // The two sign-in pages are plain page loads from another browser or site; local access admitted them.
      const signInVisit = incoming.method === 'GET' && (isMcpSignInPath(path) || isMcpSignInReturnPath(path));
      if (headers.host !== expectedHost || headers.authorization !== undefined || (!signInVisit && (headers['sec-fetch-site'] !== 'same-origin'
        || (headers.origin !== undefined && headers.origin !== origin)
        || (incoming.method !== 'GET' && headers.origin !== origin)))) {
        return sendWebResponse({ res: out, response: jsonResponse({ status: 403,
          body: { error: 'Integrations requires the local Jenzi shell.' } }) });
      }
      out.setHeader('Cache-Control', 'no-store');
      return dispatcher.handle({ incoming, out }, dispatchTiming(out, origin));
    },
  };
}
