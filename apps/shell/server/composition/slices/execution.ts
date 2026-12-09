import type { Principal } from '@jini-ai/core';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import type { DaemonRouteHost } from '@jini-ai/daemon/http';
import { createNodeDispatcher } from '@jini-ai/http-kit/node-bridge';
import { providerRoutes, providerRoutesPrefix } from '@jenzi/ai-providers/routes';
import { settingsPath, type ExecutionSettings } from '@jenzi/ai-providers/settings';

export { executionToolCatalog, openExecutionSettings, type ExecutionSettings } from '@jenzi/ai-providers/settings';
export { endpoint as fixedProviderEndpoint } from '@jenzi/ai-providers/vendor';
export { resolveTurnCredential } from '@jenzi/ai-providers/turn';

export function providerRequestKind(url: string | undefined) {
  return url === settingsPath ? 'execution' : url?.startsWith(providerRoutesPrefix) ? 'provider' : undefined;
}

export function mountProviderRoutes({ execution, operator, host, reporter }: {
  execution: ExecutionSettings; operator: Principal; host: DaemonRouteHost; reporter: ErrorReporter;
}) {
  const dispatcher = createNodeDispatcher({}, { reporter });
  for (const route of providerRoutes({ credentials: execution.credentials, operator, host })) dispatcher.server.route(route);
  return dispatcher;
}
