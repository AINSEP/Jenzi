import type { ServerResponse } from 'node:http';
import { markRequestRoute } from '@jini-ai/http-kit/observability';
import { speechPath } from '@jenzi/voice-input';
import type { ObservabilityPort } from '@jini-ai/core/contracts/observability';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import { trackHttpClient } from '@jini-ai/diagnostics/observability';
import { trackFetch } from '@jini-ai/observability';

/** Jini times each call. Its trace keeps the method, host, port and status, never the path, query, headers or body. */
export const timedClients = (observability: ObservabilityPort) =>
  (client: HttpClientPort): HttpClientPort => trackHttpClient({ client, observability });

/** Times the global fetch of the moment of each call, not the one that existed at startup, so a later replacement applies. */
export function timedFetch(observability: ObservabilityPort) {
  const live: typeof fetch = (input, init) => globalThis.fetch(input, init);
  return trackFetch({ fetch: live, observability });
}

const fixedRoutes = new Set([speechPath, '/api/tools/call', '/api/workspace-events', '/api/local-server/answer',
  '/api/settings/personal-cli-tools', '/api/ai-providers/settings', '/api/preview/changes', '/api/attachments',
  '/api/design/asset', '/api/design/capture', '/api/design/preview-shot']);

const routeGroups = ['ship', 'app-media', 'plugin-assets', 'plugins', 'terminals', 'app-backend', 'admin', 'ai-providers']
  .map(name => '/api/' + name);

export function shellRoute(path: string) {
  if (fixedRoutes.has(path)) return path;
  return routeGroups.find(group => path === group || path.startsWith(group + '/')) ?? 'unmatched';
}

export function dispatchTiming(response: ServerResponse, origin: string) {
  return { origin, onRouteMatch: ({ pattern }: { pattern: string }) => markRequestRoute({ response, pattern }) };
}
