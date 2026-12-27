import { connectMcpHttpSession, createFetchMcpHttpExchange, defaultFederationMessages } from '@jini-ai/mcp/federation';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import type { ExternalMcpProbeSessionFactory } from '@jini-ai/mcp/federation/hosted';
import { createHttpClient, createNodeGuardedHttpPorts, guardedFetch } from '@jini-ai/platform/http/guarded';

const messages = defaultFederationMessages;

// Tovu's pinned outbound policy, connected to Jini's fetch projection and MCP exchange. Private and loopback
// addresses are allowed (owner 2026-12-16): Jenzi runs on the owner's computer, the owner confirms every new
// server and address. Jini's save rule requires https off loopback, except credential-free http to a local network address
// (lan-http.ts). No redirects, size and time limits stay.
export function mcpHttpSession(testOrigin?: string,
  { plugin = false, trackClient = (client: HttpClientPort): HttpClientPort => client } = {}): ExternalMcpProbeSessionFactory {
  const makeClient = (devHostAllowlist: string[]) => trackClient(createHttpClient({
    ...createNodeGuardedHttpPorts({}), userAgent: 'Jenzi/0.1.0',
    policy: { allowedSchemes: plugin ? ['https'] : ['https', 'http'], denyPrivateAddresses: plugin, devHostAllowlist,
      maxRedirects: 0, connectTimeoutMs: 5000, maxResponseBytes: 4 * 1024 * 1024, maxDecompressedBytes: 4 * 1024 * 1024 },
  }));
  if (testOrigin && !/^http:\/\/127\.0\.0\.1:\d+$/.test(testOrigin)) throw new Error('Invalid MCP test origin.');
  const production = makeClient([]);
  const fixture = testOrigin ? makeClient(['127.0.0.1']) : undefined;
  return ({ spec, requestTimeoutMs }) => {
    const exchange = createFetchMcpHttpExchange({ fetch: async (input, init) => {
      if (typeof input !== 'string' || (init?.method !== 'POST' && init?.method !== 'DELETE') ||
          (init.body != null && typeof init.body !== 'string')) throw new Error('Unsupported MCP request.');
      const client = fixture && new URL(input).origin === testOrigin ? fixture : production;
      return guardedFetch({ client, url: input, timeoutMs: requestTimeoutMs }, {
        method: init.method, headers: init.headers, body: init.body ?? undefined,
        signal: init.signal ?? undefined, totalDeadlineMs: requestTimeoutMs, redirect: 'error',
      });
    } });
    return connectMcpHttpSession({ exchange, spec, requestTimeoutMs, messages, clientInfo: { name: 'Jenzi', version: '0.1.0' },
      bearerToken: () => undefined });
  };
}
