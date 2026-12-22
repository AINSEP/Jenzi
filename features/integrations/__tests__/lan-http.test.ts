import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { isLanHttpUrl } from '../src/lan-http.ts';
import { integrationsWorkspaceId, McpEndpointUnavailable, openIntegrationsStore } from '../src/store.ts';

// Nothing listens on the private address: reaching the connection check proves the save rule accepted it.
it('saves plain http only for a local network address with no credential in it', async () => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-lan-mcp-'));
  const store = openIntegrationsStore(data);
  const save = (url: string) => store.save({ workspaceId: integrationsWorkspaceId, principalId: 'owner', serverId: 'nas', transport: 'streamable_http',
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

it('counts carrier-grade addresses as local, but not link-local, multicast, reserved or tunnel ranges', () => {
  const lan = (url: string) => isLanHttpUrl({ url });
  expect(['http://100.64.0.1/mcp', 'http://127.0.0.1/mcp', 'http://[fd00::1]/mcp'].filter(url => !lan(url))).toEqual([]);
  expect(['http://224.0.0.1/mcp', 'http://240.0.0.1/mcp', 'http://[2001::1]/mcp', 'http://[64:ff9b:1::1]/mcp'].filter(lan)).toEqual([]);
  expect(['http://169.254.169.254/mcp', 'http://[fe80::1]/mcp'].filter(lan)).toEqual([]);
});
