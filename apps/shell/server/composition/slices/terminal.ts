import { ToolInputError } from '@jini-ai/core';
import { createWorkspaceTerminal } from '@jenzi/terminal/server';
import { terminalRoutes } from '@jini-ai/daemon/http';
import { createNodeDispatcher } from '@jini-ai/http-kit/node-bridge';
import { loadRealSpawnPty } from '@jini-ai/server/adapters/node-pty';
import { operator } from './chat.ts';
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
      try { return await projectRoot(request.resourceRef); } catch (error) {
        // A refused or missing app is an ordinary answer.
        if (!(error instanceof ToolInputError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') reporter.record({ error, step: 'Open a terminal', operation: 'jenzi.terminal' });
        return null;
      }
    },
  } });
  for (const route of routes) dispatcher.server.route(route);
  function watch(id: string, lastEventId: number, send: (value: unknown, cursor: number) => void) {
    const sink: Parameters<typeof manager.attach>[0]['sink'] = {
      send(event, data, cursor) { send({ event, data }, cursor); },
      end() { /* An exiting PTY already sent its exit event. */ },
    };
    const result = manager.attach({ principal: operator, id, lastEventId, sink });
    return () => { if (result === 'attached') manager.detach({ id, sink }); };
  }
  return { handle: dispatcher.handle, watch, close };
}
