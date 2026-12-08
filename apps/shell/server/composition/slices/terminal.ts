import { createWorkspaceTerminal } from '@jenzi/terminal/server';
import { terminalRoutes } from '@jini-ai/daemon/http';
import { createNodeDispatcher } from '@jini-ai/http-kit/node-bridge';
import { loadRealSpawnPty } from '@jini-ai/server/adapters/node-pty';
import { operator } from '../../agent.ts';
import { routeHost } from '../../daemon-http.ts';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';

export function bindWorkspaceTerminal({ origin, projectRoot, reporter }: { origin: string; reporter: ErrorReporter; projectRoot: (id: string) => Promise<string> }) {
  const { manager, toolExecutor, close } = createWorkspaceTerminal({
    loadSpawnPty: () => loadRealSpawnPty({}),
    canCreate: (id, input) => id === operator.id && !(input as { shell?: string }).shell,
  });
  const dispatcher = createNodeDispatcher({}, { reporter });
  const host = routeHost(() => Number(new URL(origin).port), reporter);
  const routes = terminalRoutes({ host, deps: {
    manager, toolExecutor, principal: operator,
    async resolveRoot({ request }) {
      try { return await projectRoot(request.resourceRef); } catch { return null; }
    },
  } });
  for (const route of routes) dispatcher.server.route(route);
  return { handle: dispatcher.handle, close };
}
