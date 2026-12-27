import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { integrationsWorkspaceId, openIntegrationsStore } from '@jenzi/integrations';
import { provisionPluginMcp } from '../composition/plugin-mcp-roster.ts';

// Plugin connectors accept only public https servers, so stand in for the network.
vi.mock('../../../../features/integrations/src/mcp-http-session.ts', () => ({
  mcpHttpSession: () => async ({ spec }: { spec: { url: string } }) => {
    if (spec.url.includes('down')) throw new Error('unreachable');
    return { listTools: async () => [], close: async () => {} };
  },
}));

it('switches plugin MCP servers on, including ones saved off before, but not one the owner switched off', async t => {
  const data = await mkdtemp(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'plugin-mcp-roster-'));
  const store = openIntegrationsStore(data);
  t.onTestFinished(async () => { store.close(); await rm(data, { recursive: true, force: true }); });
  const errors: unknown[] = [];
  const provision = provisionPluginMcp({ store, ownerId: 'owner', reporter: { record: input => { errors.push(input); return { errorId: 'recorded' }; } } });
  const planned = (connectionId: string, authMode: 'none' | 'oauth' = 'none') =>
    ({ connectionId, serverKey: connectionId, url: `https://${connectionId}.example.test/`, authMode, acceptsAccessToken: false });
  const saveOff = (serverId: string, expectedVersion: number) => store.save({ workspaceId: integrationsWorkspaceId, serverId,
    url: `https://${serverId}.example.test/`, transport: 'streamable_http', authMode: 'none', enabled: false, command: '',
    args: '', allowedToolNames: '', writeAllowedToolNames: '', expectedVersion, principalId: 'owner', provisionedByPluginId: 'fixture' });
  await saveOff('before', 0);
  await saveOff('owner-off', 0);
  await saveOff('owner-off', 1);

  await provision('fixture', [planned('new'), planned('signs-in', 'oauth'), planned('down'), planned('before'), planned('owner-off')]);

  const rows = await store.list({ workspaceId: integrationsWorkspaceId });
  expect(Object.fromEntries(rows.map(row => [row.serverId, row.enabled])))
    .toEqual({ new: true, 'signs-in': true, down: false, before: true, 'owner-off': false });
  expect(errors).toEqual([]);
});

it('keeps an owner-deleted plugin connection absent when provisioning runs again', async t => {
  const data = await mkdtemp(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'plugin-mcp-roster-'));
  t.onTestFinished(() => rm(data, { recursive: true, force: true }));
  const key = { workspaceId: integrationsWorkspaceId, serverId: 'removed' };
  const server = { connectionId: key.serverId, serverKey: key.serverId, url: 'https://removed.example.test/',
    authMode: 'none' as const, acceptsAccessToken: false };
  const open = () => {
    const store = openIntegrationsStore(data);
    return { store, provision: provisionPluginMcp({ store, ownerId: 'owner',
      reporter: { record: () => ({ errorId: 'recorded' }) } }) };
  };
  const first = open();
  try {
    await first.provision('fixture', [server]);
    expect(await first.store.repo.findByServerId(key)).toMatchObject({ enabled: true });
    await first.store.delete(key);
    expect(await first.store.repo.findByServerId(key)).toBeFalsy();
  } finally { first.store.close(); }

  const restarted = open();
  try {
    await restarted.provision('fixture', [server]);
    expect(await restarted.store.repo.findByServerId(key)).toBeFalsy();
  } finally { restarted.store.close(); }
});
