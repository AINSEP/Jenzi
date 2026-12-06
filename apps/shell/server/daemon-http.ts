import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { createLocalSameOriginPolicy } from '@jini-ai/core/contracts/server';
import { createErrorCatalog } from '@jini-ai/core/errors/catalog';
import { createErrorReporter } from '@jini-ai/core/errors/reporter';
import { createConsoleLogger } from '@jini-ai/core/primitives';
import type { AssistantBridgeAppPort } from '@jini-ai/daemon/host';
import type { DaemonRouteHost } from '@jini-ai/daemon/http';
import { createReporterRouteInternalError } from '@jini-ai/http-kit';
import { createNodeDispatcher } from '@jini-ai/http-kit/node-bridge';
import { listenTcp, type PortPlan } from './port-plan.ts';
import { withAinsepCatalog } from './ainsep-bridge.ts';

export const versions = { app: 'Jenzi', jini: '0.7.5' };
export const reporter = createErrorReporter({
  ids: { newId: () => 'ERR-' + Array.from({ length: 4 }, () => randomBytes(2).toString('hex').toUpperCase()).join('-') },
  clock: { nowMs: Date.now },
  logger: createConsoleLogger({ prefix: '[Jenzi]' }),
  observability: { reportError() {} },
  catalog: createErrorCatalog({ sentences: [], scopes: [] }),
  versions,
});

export function routeHost(port: () => number): DaemonRouteHost {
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

/** Bind the Jini run-scoped MCP routes to an authenticated IPv4 loopback listener. */
export function createAssistantBridge(portPlan: PortPlan, scopeOf: Parameters<typeof withAinsepCatalog>[3]): AssistantBridgeAppPort {
  return {
    prepare({ authenticate }) {
      const dispatcher = createNodeDispatcher({}, { reporter });
      let boundPort = 0;
      const hostRoutes = routeHost(() => boundPort);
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
              void dispatcher.handle({ incoming, out }, { origin: `http://${host}:${port}` });
            });
            await listenTcp(server, port, host);
            boundPort = port;
            return server;
          });
          return {
            url: `http://${host}:${boundPort}`,
            close: () => new Promise<void>((resolve, reject) => {
              server.close((error) => { release(); error ? reject(error) : resolve(); });
              server.closeAllConnections();
            }),
          };
        },
      };
    },
  };
}
