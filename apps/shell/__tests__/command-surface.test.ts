import { expect, test } from 'vitest';
import { META_TOOLS } from '@jini-ai/mcp';
import { assertCommandSurface, createCommandSurfaceFixture } from '@jini-ai/mcp/testing';
import { bindCommands } from '../server/commands.ts';

test('hosted command adapter conforms with trusted caller context and exact dispatch counts', async () => {
  const fixture = createCommandSurfaceFixture({ context: { runId: 'fixture' } });
  if (!Array.isArray(fixture.host.commands)) throw new Error('Expected the fixture command array');
  const surface = bindCommands(fixture.host.commands.map(command => 'input' in command ? {
    ...command, inputSchema: command.input, inputExample: command.example,
  } : command), fixture.host);
  await assertCommandSurface(surface, { fixture });
  expect(surface.providerTools.map(({ id }) => id).sort()).toEqual(Object.values(META_TOOLS).sort());
});

test('an admission change hides a command without rebuilding the hosted roster', async () => {
  let granted = true;
  const surface = bindCommands([{ id: 'fixture.read', readOnly: true, inputSchema: { type: 'object' } }], {
    admit: () => granted,
    dispatch: () => { throw new Error('Revoked command reached dispatch'); },
  });
  const describe = { name: META_TOOLS.describe, input: { id: 'fixture.read' } };
  expect(JSON.parse((await surface.executeTool(describe)).content as string).callAs).toBe('gateway');
  granted = false;
  expect((await surface.executeTool(describe)).isError).toBe(true);
  expect((await surface.executeTool({ name: META_TOOLS.executeReadonly, input: { toolId: 'fixture.read', input: {} } })).isError).toBe(true);
  await assertCommandSurface(surface);
});

test('host-only and authenticated-frontend descriptors stay outside model discovery', async () => {
  const surface = bindCommands([
    { id: 'terminal.create', description: 'Open a terminal', metadata: { callerScope: 'host-only' } },
    { id: 'daemon.db.inspect', description: 'Inspect the DB', metadata: { callerScope: 'host-only' } },
    { id: 'frontend.only', description: 'UI-only command', metadata: { callerScope: 'authenticated-frontend' } },
  ], { dispatch: () => { throw new Error('Host-only tool reached dispatch'); } });
  for (const id of ['terminal.create', 'daemon.db.inspect', 'frontend.only']) {
    const result = await surface.executeTool({ name: META_TOOLS.describe, input: { id } });
    expect(result.isError, id).toBe(true);
  }
});
