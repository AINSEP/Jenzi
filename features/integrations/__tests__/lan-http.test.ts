import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { integrationsWorkspaceId, McpEndpointUnavailable, openIntegrationsStore } from '../src/store.ts';

// Nothing listens on the private address: reaching the connection check proves the save rule accepted it.
it('saves plain http only for a local network address with no credential in it', async () => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-lan-mcp-'));
  const store = openIntegrationsStore(data);
  const save = (url: string) => store.save({ workspaceId: integrationsWorkspaceId, serverId: 'nas', transport: 'streamable_http',
    url, enabled: true, command: '', args: '', allowedToolNames: '', writeAllowedToolNames: '' });
  try {
    await expect(save('http://192.168.255.254:9/mcp')).rejects.toBeInstanceOf(McpEndpointUnavailable);
    await expect(save('http://93.184.216.34/mcp')).rejects.toThrow('must use https');
    await expect(save('http://mcp.example.org/mcp')).rejects.toThrow('must use https');
    await expect(save('http://192.168.255.254:9/mcp?key=1')).rejects.toThrow('without a password or token');
  } finally {
    store.close();
    await rm(data, { recursive: true, force: true });
  }
}, 30_000);
