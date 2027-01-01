import { dispatchTiming } from './call-timings.ts';
import { mountObservabilityRoutes } from '@jini-ai/observability/routes';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { browserTelemetryRoute, MAX_TELEMETRY_BODY_BYTES } from '@jini-ai/cms/admin-http/routes/system/browser-telemetry';
import { observabilityStatusRoute } from '@jini-ai/cms/admin-http/routes/system/observability-status';
import { toolGapsRoute } from '@jini-ai/cms/admin-http/routes/system/tool-gaps';
import type { ToolGapEntry } from '@jini-ai/core/contracts/site/daemon-tool-audit';
import { serverLogsRoute } from '@jini-ai/cms/admin-http/routes/system/server-logs';
import { hostedJsonRoute, jsonErrorResponse, jsonResponse, ok, recordRouteIncident, type JsonRoutePorts } from '@jini-ai/core/contracts/server';
import { rejectRoute, RouteRefusalError } from '@jini-ai/core/errors/route-refusal';
import { createMemoryCounterStore, createRateLimiter } from '@jini-ai/http-kit/rate-limit';
import { createNoopTracker, handleRendererFaultV1 } from '@jini-ai/diagnostics/observability';
import { createNodeDispatcher, sendWebResponse } from '@jini-ai/http-kit/node-bridge';
import { parseServerLogFilters, readServerLogs, ServerLogFilterError } from '@jini-ai/diagnostics/server-logs/read-server-logs';
import { browserObservabilityPath, livePreviewRoute, observationsPath, rendererFaultPath } from '../../src/shared/paths.ts';
import { pagePaths } from '../../src/shared/shell-pages.ts';
import { routeHost } from '../daemon-http.ts';
import type { ShellObservability } from './observability.ts';

import { observabilityWorkspaceId } from '@jenzi/observability/server';
export { observabilityWorkspaceId };

export function createObservabilityRoutes(origin: string, observability: ShellObservability, ownerId: string,
  listToolGaps: () => readonly ToolGapEntry[] | Promise<readonly ToolGapEntry[]>) {
  const { reporter, outbound } = observability;
  const expectedHost = new URL(origin).host;
  const dispatcher = createNodeDispatcher({}, { reporter });
  const daemonHost = routeHost(() => Number(new URL(origin).port), reporter);
  const host = { ...daemonHost, context: { ...daemonHost.context, errors: { reporter, observability: outbound } } };

  // Report unavailable capture as an empty report, separate from a healthy store's empty window.
  const noExamples = async () => [];
  const reader = observability.traceReader ?? {
    readTimings: async () => ({ rows: [], truncated: false, recording: false }),
    readExamples: noExamples,
    readSlowest: noExamples,
    readTraceSpans: async () => ({ spans: [], truncated: false }),
    readLaunches: async () => ({ launches: [], truncated: false, recording: false }),
  };
  mountObservabilityRoutes({
    reader,
    host: { mount(route) {
      // Keep writes limited to Clear behind the local browser gate and explicit confirmation.
      if (route.access !== 'read' && route.access !== 'ingest' && route.id !== 'clear') return;
      const path = route.access === 'ingest' ? browserObservabilityPath : observationsPath + route.path;
      dispatcher.server.route({ ...route, path, handler: context => {
        const headers = context.request.headers;
        const from = headers.get('origin');
        if (headers.get('host') !== expectedHost || headers.get('sec-fetch-site') !== 'same-origin'
            || headers.has('authorization') || (from !== null && from !== origin)) {
          return jsonResponse({ status: 403, body: { error: 'Use the local shell to read timings.' } });
        }
        if (route.id === 'clear' && headers.get('x-jenzi-confirm-clear') !== 'true') {
          return jsonResponse({ status: 403, body: { error: 'Confirm before clearing recorded data.' } });
        }
        return route.handler(context);
      } });
    } },
  }, {
    clear: observability.clearTrace,
    ingest: { observability: outbound, signals: observability.traceSignals },
    origin: host.context,
    onError: ({ error }) => reporter.record({ error, step: 'Handle local telemetry', operation: 'observability.telemetry' }),
  });

  function ports<Deps>(): JsonRoutePorts<Deps, { id: string }> {
    return {
      workspace: ({ raw }) => {
        if (raw.params.workspaceId !== observabilityWorkspaceId) rejectRoute({ status: 404, error: 'Workspace not found.' });
      },
      authenticate: () => ({ id: ownerId }), // The Node admission gate below already established the local owner.
      authorize: ({ context, permission }) => {
        if (context?.id !== ownerId || permission !== 'system.read') rejectRoute({ status: 403, error: 'System read not allowed.' });
      },
      onError: ({ error }) => {
        if (error instanceof RouteRefusalError) return jsonResponse(error.response);
        return jsonErrorResponse({ error: recordRouteIncident({ error, reporter,
          step: 'Read local observability', message: 'Jenzi could not read local observability. Try refreshing.' }) });
      },
    };
  }

  dispatcher.server.route(hostedJsonRoute({
    spec: { ...observabilityStatusRoute, ports: ports(),
      async handle(input, options) {
        const result = await observabilityStatusRoute.handle(input, options);
        return result.ok ? ok({ value: { ...result.value, ...observability.status() } }) : result;
      },
    },
    deps: {
      workspaceId: observabilityWorkspaceId,
      authorize: async () => ({ allowed: false, reason: 'Export is disabled.' }), // No test-send is bound.
      observability: outbound,
      observabilityEnabled: () => observability.status().enabled,
      serviceName: 'jenzi',
    }, host,
  }));
  dispatcher.server.route(hostedJsonRoute({
    spec: { ...serverLogsRoute, ports: ports() },
    deps: {
      parseServerLogFilters,
      readServerLogs: filters => readServerLogs({ logs: observability.source() }, filters),
      serverLogFilterReply: ({ error }) => error instanceof ServerLogFilterError ? error.message : undefined,
    }, host,
  }));

  dispatcher.server.route(hostedJsonRoute({
    spec: { ...toolGapsRoute, ports: ports() },
    deps: {
      workspaceId: observabilityWorkspaceId, ownerPrincipalId: Promise.resolve(ownerId),
      toolGaps: { list: async () => [...await listToolGaps()] },
    }, host,
  }));

  const limiter = createRateLimiter({
    profile: { windowSeconds: 60, max: 60, burst: 0 }, // Tovu's browser-per-principal profile.
    clock: { nowMs: Date.now }, store: createMemoryCounterStore({}),
  });
  // jini-first: glue — Apply Jenzi's owner limit and allowed shell route templates to renderer faults.
  const allowedRoutes = new Set([...Object.values(pagePaths), livePreviewRoute]
    .map(path => path === '/' ? '/admin' : '/admin' + path));
  dispatcher.server.route({
    method: 'POST', path: rendererFaultPath,
    async handler({ request }) {
      const limit = await limiter.check({ key: ownerId });
      if (!limit.allowed) {
        return jsonResponse({ status: 429, body: { error: 'Too many renderer faults.' } },
          { headers: { 'Retry-After': String(limit.retryAfterSeconds) } });
      }
      return handleRendererFaultV1(request, {
        admit: () => true, // Node admission below runs before the dispatcher.
        isAllowedRoute: route => allowedRoutes.has(route),
        record: async ({ route }) => {
          if (request.headers.get('x-jenzi-fault') !== 'observability-request') return observability.recordRendererFault({ route });
          const ids = outbound.activeTraceIds?.();
          if (!ids) return observability.recordRendererFault({ route });
          const { errorId } = reporter.record({ error: new Error('Browser request failed'),
            step: 'Reach local observability (browser network request)', operation: 'jenzi.ui' });
          return { ingressId: ids.traceId, errorId };
        },
      });
    },
  });
  dispatcher.server.route(hostedJsonRoute({
    // Jini's Node dispatcher checks the declared length and caps decoded request bytes.
    spec: { ...browserTelemetryRoute, maxBodyBytes: MAX_TELEMETRY_BODY_BYTES,
      ports: { authenticate: () => ({ id: ownerId }) } },
    deps: {
      limiter, credentialKind: ({ context }) => context?.id === ownerId ? 'session' : 'unavailable',
      tracker: {
        capture: createNoopTracker({}).capture,
        // The legacy telemetry wire still answers 204.
        error: () => { observability.recordRendererFault({ requireStored: false }); },
      },
    }, host,
  }));

  return {
    matches: (path: string) => path.startsWith(observationsPath + '/') || path === browserObservabilityPath || path === browserTelemetryRoute.path || path === rendererFaultPath || /^\/api\/admin\/v1\/workspaces\/[^/]+\/system\/(server-logs|observability-status|tool-gaps)$/.test(path),
    handle(incoming: IncomingMessage, out: ServerResponse) {
      const headers = incoming.headers;
      if (headers.host !== expectedHost || headers['sec-fetch-site'] !== 'same-origin'
        || (headers.origin !== undefined && headers.origin !== origin)
        || (incoming.method === 'POST' && headers.origin !== origin) || headers.authorization !== undefined) {
        return sendWebResponse({ res: out, response: jsonResponse({ status: 403,
          body: { error: 'Observability requires the local Jenzi shell.' } }) });
      }
      return dispatcher.handle({ incoming, out }, dispatchTiming(out, origin));
    },
  };
}
