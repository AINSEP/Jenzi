import type { ObservabilityPort } from '@jini-ai/core/contracts/observability';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import { trackHttpClient } from '@jini-ai/diagnostics/observability';

/** Jini times each call. Its trace keeps the method, host, port and status, never the path, query, headers or body. */
export const timedClients = (observability: ObservabilityPort) =>
  (client: HttpClientPort): HttpClientPort => trackHttpClient({ client, observability });
