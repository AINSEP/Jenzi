import { createToolRegistry } from '@jini-ai/core';
import { createTerminalSessionManager, createTerminalToolRegistrations, createToolExecutor } from '@jini-ai/daemon';
import { terminalRoutes } from '@jini-ai/daemon/http';
import { createNodeDispatcher } from '@jini-ai/http-kit/node-bridge';
import { createTerminalService } from '@jini-ai/platform';
import { loadRealSpawnPty } from '@jini-ai/server/adapters/node-pty';
import { operator } from './agent.ts';
import { routeHost } from './daemon-http.ts';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';

export function createWorkspaceTerminal({ origin, projectRoot, reporter }: { origin: string; reporter: ErrorReporter; projectRoot: (id: string) => Promise<string> }) {
  const terminalService = createTerminalService({
    async loadSpawnPty() {
      const spawn = await loadRealSpawnPty({});
      return (...args) => {
        const pty = spawn(...args);
        // Interactive POSIX shells can ignore SIGTERM. Hang up the owned PTY on Close or shutdown.
        return { ...pty, kill: signal => pty.kill(process.platform !== 'win32' && signal === 'SIGTERM' ? 'SIGHUP' : signal) };
      };
    },
    maxBufferBytes: 64_000,
  });
  const manager = createTerminalSessionManager({ terminalService });
  const registry = createToolRegistry({});
  registry.register(createTerminalToolRegistrations({ manager }, {
    policy: { authorize: ({ principal, input }) =>
      principal.id === operator.id && !(input as { shell?: string }).shell ? 'allow' : 'deny' },
  }).create);
  const toolExecutor = createToolExecutor({ registry });
  const dispatcher = createNodeDispatcher({}, { reporter });
  const host = routeHost(() => Number(new URL(origin).port), reporter);
  const routes = terminalRoutes({ host, deps: {
    manager, toolExecutor, principal: operator,
    async resolveRoot({ request }) {
      try { return await projectRoot(request.resourceRef); } catch { return null; }
    },
  } });
  for (const route of routes) dispatcher.server.route(route);
  return { handle: dispatcher.handle, close: () => manager.shutdownActive() };
}
