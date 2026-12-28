// jini-first: glue — Bind the Agent Plugin archive downloader to Jini's guarded HTTPS client.
import type { createAgentPluginLifecycle } from '@jini-ai/agent-plugins/lifecycle';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import { createHttpClient, createNodeGuardedHttpPorts, guardedFetch } from '@jini-ai/platform/http/guarded';
import { maxZipBytes } from './zip.ts';

type ArchivePorts = Pick<Parameters<typeof createAgentPluginLifecycle>[0], 'fetch' | 'outboundGuard'>;

export function pluginArchiveNetwork(trackClient: (client: HttpClientPort) => HttpClientPort = client => client): ArchivePorts {
  const client = trackClient(createHttpClient({
    ...createNodeGuardedHttpPorts({}), userAgent: 'Jenzi',
    policy: { allowedSchemes: ['https'], denyPrivateAddresses: true, devHostAllowlist: [], maxRedirects: 0,
      connectTimeoutMs: 10_000, maxResponseBytes: maxZipBytes, maxDecompressedBytes: maxZipBytes },
  }));
  const assertAllowed: ArchivePorts['outboundGuard']['assertAllowed'] = async ({ url }) => {
    const destination = new URL(url);
    if (destination.protocol !== 'https:' || destination.username || destination.password) {
      throw new Error('Agent plugin archives require a public HTTPS URL without embedded credentials.');
    }
  };
  return {
    outboundGuard: { assertAllowed },
    async fetch(input, init) {
      await assertAllowed(input);
      // Jini's archive loader owns the redirect loop. Each hop gets fresh DNS validation and pinning.
      return guardedFetch({ client, url: input.url, timeoutMs: 10_000 }, {
        method: 'GET', signal: init?.signal ?? undefined, redirect: 'manual', totalDeadlineMs: 30_000,
      });
    },
  };
}
