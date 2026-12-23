import type { IncomingMessage, ServerResponse } from 'node:http';
import { integrationsClock, integrationsWorkspaceId, McpEndpointUnavailable, type openIntegrationsStore, type bindMcpFederation } from '@jenzi/integrations';
import { integrationsToolRegistrations } from '@jenzi/integrations/tools';
import { externalMcpListRoute } from '@jini-ai/cms/admin-http/routes/external-mcp/list';
import { externalMcpPutRoute } from '@jini-ai/cms/admin-http/routes/external-mcp/put';
import { externalMcpDeleteRoute } from '@jini-ai/cms/admin-http/routes/external-mcp/delete';
import { externalMcpProbeRoute } from '@jini-ai/cms/admin-http/routes/external-mcp/probe';
import { externalMcpAdmissionsRoute } from '@jini-ai/cms/admin-http/routes/external-mcp/admissions';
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
  return {
    registrations(scopeOf: Parameters<typeof integrationConfirmation>[1]) {
      const approvals = integrationConfirmation(ownerId, scopeOf);
      return integrationsToolRegistrations({ store, federation, ownerId, approvals, surfaces: approvals.surfaces, deleteServer,
        createProbeLimiter: () => limiter });
    },
    matches: (path: string) => /^\/api\/admin\/v1\/workspaces\/[^/]+\/mcp-servers(?:\/|$)/.test(path),
    handle(incoming: IncomingMessage, out: ServerResponse) {
      const headers = incoming.headers;
      if (headers.host !== expectedHost || headers['sec-fetch-site'] !== 'same-origin'
        || (headers.origin !== undefined && headers.origin !== origin)
        || (incoming.method !== 'GET' && headers.origin !== origin) || headers.authorization !== undefined) {
        return sendWebResponse({ res: out, response: jsonResponse({ status: 403,
          body: { error: 'Integrations requires the local Jenzi shell.' } }) });
      }
      out.setHeader('Cache-Control', 'no-store');
      return dispatcher.handle({ incoming, out }, { origin });
    },
  };
}
