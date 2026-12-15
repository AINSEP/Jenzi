import type { OperationTracker } from '@jini-ai/core/contracts/observability';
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
import { engineNames } from '../src/shared/contracts.ts';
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

type BridgeScope = NonNullable<ReturnType<Parameters<typeof withAinsepCatalog>[3]>> & { trace?: { tracker: OperationTracker } };

/** Bind the Jini run-scoped MCP routes to an authenticated IPv4 loopback listener. */
export function createAssistantBridge(portPlan: PortPlan, scopeOf: (input: { runId: string }) => BridgeScope | null | undefined,
  { reporter, ingress, sqlite }: ShellObservability, { opencodeAdmitted = false } = {}): AssistantBridgeAppPort {
  return {
    prepare({ authenticate }) {
      const dispatcher = createNodeDispatcher({}, { reporter });
      let boundPort = 0;
      const hostRoutes = routeHost(() => boundPort, reporter);
      // RUN_TOOLS advertises list_agents against this bridge. Serve the static, host-supported
      // registration only; CLI discovery and rescan are not part of the MCP contract.
      dispatcher.server.route(hostedJsonRoute({ spec: agentListRoute, host: hostRoutes, deps: {
        listAgents: () => AGENT_DEFS.filter(({ id }) => Object.hasOwn(engineNames, id)
          && (id !== 'opencode' || opencodeAdmitted)).map(({ id, name }) => ({ id, name })),
      } }));
      return {
        routeHost: hostRoutes,
        mount: ({ routes }) => {
          for (const route of routes) dispatcher.server.route(withAinsepCatalog(route, hostRoutes, authenticate, scopeOf));
        },
        async listen({ host }) {
          const { value: server, release } = await portPlan.bind('agent bridge', async (port) => {
            const server = createServer((incoming, out) => {
              const decision = authenticate({ authorization: incoming.headers.authorization });
              if (!decision.allowed) {
                out.writeHead(decision.status, { 'Content-Type': 'application/json' });
                out.end(JSON.stringify({ error: decision.error }));
                return;
              }
              const tracker = sqlite && scopeOf({ runId: decision.caller.runId })?.trace?.tracker;
              void ingress(() => dispatcher.handle({ incoming, out }, { origin: `http://${host}:${port}` }), tracker);
            });
            await listenTcp(server, port, host);
            boundPort = port;
            return server;
          });
          return {
            url: `http://${host}:${boundPort}`,
            close: () => new Promise<void>((resolve, reject) => {
              server.close((error) => {
                release();
                if (error) reject(error);
                else resolve();
              });
              server.closeAllConnections();
            }),
          };
        },
      };
    },
  };
}
