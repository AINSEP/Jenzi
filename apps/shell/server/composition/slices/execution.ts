import type { Principal } from '@jini-ai/core';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import type { DaemonRouteHost } from '@jini-ai/daemon/http';
import { createNodeDispatcher } from '@jini-ai/http-kit/node-bridge';
import { providerRoutes, providerRoutesPrefix } from '../provider-routes.ts';
import { settingsPath, type ExecutionSettings } from '@jenzi/ai-providers/server';

export { executionToolCatalog, openExecutionSettings, resolveTurnCredential, type ExecutionSettings } from '@jenzi/ai-providers/server';
export { fixedProviderPreset } from '@jenzi/ai-providers';

export function providerRequestKind(url: string | undefined) {
  return url === settingsPath ? 'execution' : url?.startsWith(providerRoutesPrefix) ? 'provider' : undefined;
}

export function mountProviderRoutes({ execution, operator, host, reporter, providerFetch, catalogFetch }: {
  execution: ExecutionSettings; operator: Principal; host: DaemonRouteHost; reporter: ErrorReporter; providerFetch?: typeof fetch; catalogFetch?: typeof fetch;
}) {
  const dispatcher = createNodeDispatcher({}, { reporter });
  for (const route of providerRoutes({ credentials: execution.credentials, operator, host, reporter, providerFetch, catalogFetch })) dispatcher.server.route(route);
  return dispatcher;
}
