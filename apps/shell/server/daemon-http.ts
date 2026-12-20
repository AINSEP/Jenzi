import type { OperationTracker } from '@jini-ai/core/contracts/observability';
import { AsyncLocalStorage } from 'node:async_hooks';
import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { AGENT_DEFS } from '@jini-ai/agent-runtime';
import { createLocalSameOriginPolicy, hostedJsonRoute } from '@jini-ai/core/contracts/server';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import type { ShellObservability } from './composition/observability.ts';
import type { AssistantBridgeAppPort } from '@jini-ai/daemon/host';
import { agentListRoute, type DaemonRouteHost } from '@jini-ai/daemon/http';
import { createReporterRouteInternalError } from '@jini-ai/http-kit';
import { createNodeDispatcher } from '@jini-ai/http-kit/node-bridge';
import { opencodeEngineId } from '../src/shared/contracts.ts';
import { listenTcp, type PortPlan } from './port-plan.ts';
import { withAinsepCatalog } from './ainsep-bridge.ts';

export function routeHost(port: () => number, reporter: ErrorReporter): DaemonRouteHost {
  return {
    context: { originPolicy: createLocalSameOriginPolicy({ port, env: {}, config: {
      bindHostEnvVar: 'JINI_BIND_HOST', webPortEnvVar: 'JINI_WEB_PORT', allowedOriginsEnvVar: 'JINI_ALLOWED_ORIGINS',
    } }) },
    reportInternalError: createReporterRouteInternalError({ reporter }),
    scheduler: {
      every: ({ callback, intervalMs }) => setInterval(callback, intervalMs).unref(),
      cancel: ({ handle }) => clearInterval(handle as NodeJS.Timeout),
    },
    timingSafeEqual: ({ left, right }) => timingSafeEqual(left, right),
    jsonBodyMaxBytes: 512_000,
  };
}

type BridgeScope = NonNullable<ReturnType<Parameters<typeof withAinsepCatalog>[3]>> & {
  trace?: { tracker: OperationTracker }; ownerStopped?: () => boolean;
  workspace?: { id: string; snapshot: { revision: { revisionId: string } } };
};
type BridgeOptions = { opencodeAdmitted?: boolean; knownTools?: ReadonlySet<string>; toolCallJsonMaxBytes?: number };

/** Bind the Jini run-scoped MCP routes to an authenticated IPv4 loopback listener. */
export function createAssistantBridge(portPlan: PortPlan, scopeOf: (input: { runId: string }) => BridgeScope | null | undefined,
  { reporter, ingress, sqlite, withApp }: ShellObservability, { opencodeAdmitted = false, knownTools, toolCallJsonMaxBytes }: BridgeOptions = {}): AssistantBridgeAppPort {
  return {
    prepare({ authenticate }) {
      const dispatcher = createNodeDispatcher({}, { reporter });
      let boundPort = 0;
      // The daemon may retire its run before the tool settles. Keep only this
      // authenticated request's scope available to the route's error adapter.
      const active = new AsyncLocalStorage<{ runId: string; scope: BridgeScope }>();
      const base = routeHost(() => boundPort, reporter);
      const hostRoutes: DaemonRouteHost = { ...base,
        jsonBodyMaxBytes: toolCallJsonMaxBytes ?? base.jsonBodyMaxBytes,
        reportInternalError(input, options) {
          const { report } = input;
          const request = active.getStore();
          if (!request || !('runId' in report) || report.runId !== request.runId ||
            !('source' in report) || report.source !== 'delegated-tool-execute') return base.reportInternalError(input, options);
          const status = 'status' in report ? report.status : undefined;
          if (status === 'cancelled' && report.error === 'cancelled' && request.scope.ownerStopped?.()) {
            return { code: 'CONFLICT', message: 'The owner stopped this reply.' };
          }
          const tool = 'toolId' in report && typeof report.toolId === 'string' && knownTools?.has(report.toolId)
            ? report.toolId : input.logSource;
          const app = request.scope.workspace;
          const logSource = status === 'timed-out' ? tool + ' (timeout)' : status === 'cancelled' ? tool + ' (cancelled)' : tool;
          return withApp(app && { appId: app.id, revision: app.snapshot.revision.revisionId },
            () => base.reportInternalError({ ...input, logSource }, options));
        },
      };
      // list_agents describes registration only. A roster read must never probe a CLI.
      dispatcher.server.route(hostedJsonRoute({ spec: agentListRoute, host: base, deps: {
        listAgents: () => AGENT_DEFS.filter(({ id }) => id !== opencodeEngineId || opencodeAdmitted)
          .map(({ id, name }) => ({ id, name })),
      } }));
      return {
        routeHost: hostRoutes,
        mount: ({ routes }) => {
          for (const route of routes) {
            // Jini also constructs describe-batch with the bridge host. Keep its original budget.
            if (route.method === 'POST' && route.path === '/api/tools/describe-batch') {
              dispatcher.server.route({ ...route, maxBodyBytes: base.jsonBodyMaxBytes });
            } else {
              dispatcher.server.route(withAinsepCatalog(route, hostRoutes, authenticate, scopeOf));
            }
          }
        },
        async listen({ host }) {
          const { stop } = await portPlan.bind('agent bridge', { async start(port) {
            const server = createServer((incoming, out) => {
              const decision = authenticate({ authorization: incoming.headers.authorization });
              if (!decision.allowed) {
                out.writeHead(decision.status, { 'Content-Type': 'application/json' });
                out.end(JSON.stringify({ error: decision.error }));
                return;
              }
              const { runId } = decision.caller;
              const scope = scopeOf({ runId });
              const handle = () => ingress(() => dispatcher.handle({ incoming, out }, { origin: `http://${host}:${port}` }),
                sqlite && scope?.trace?.tracker);
              if (scope) void active.run({ runId, scope }, handle);
              else void handle();
            });
            await listenTcp(server, port, host);
            boundPort = port;
            return server;
          }, stop: server => new Promise<void>((resolve, reject) => {
              server.close(error => error ? reject(error) : resolve());
              server.closeAllConnections();
            }) });
          return { url: `http://${host}:${boundPort}`, close: stop };
        },
      };
    },
  };
}
