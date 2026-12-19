import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { mcpHttpSession } from '../src/mcp-http-session.ts';

// Owner 2026-12-16: an MCP server the owner added on this computer or the local network is reachable. The owner
// confirms every saved server; Jini's save rule still requires https off loopback.
it('connects to an MCP server the owner runs on this computer, with no test origin', async () => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(req.method + ' ' + req.url);
    res.writeHead(500).end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const session = mcpHttpSession();
    await session({ spec: { url: `http://127.0.0.1:${port}/mcp`, headers: {} } as never, requestTimeoutMs: 3000 }).catch(() => undefined);
    expect(seen).toContain('POST /mcp');
  } finally {
    server.close();
  }
});
