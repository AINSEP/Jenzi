import { createToolRegistry } from '@jini-ai/core';
import { createToolExecutor } from '@jini-ai/daemon';
import { expect, it } from 'vitest';
import { bindProjectToolPolicy } from '../server/project-tool-policy.ts';
import { reportingCard } from '../server/tool-approval.ts';

// Some cards are shown from inside a tool's own work (LAN sharing, an unverified undo, running tests).
async function writeWhileCardWaits(carded: 'workspace.local_server' | 'workspace.run_tests') {
  let answer!: (decision: 'confirm' | 'deny') => void;
  let shown!: () => void;
  const waiting = new Promise<void>(resolve => { shown = resolve; });
  const written: string[] = [];
  const scope = { onConfirm: reportingCard(async () => { shown(); return new Promise<'confirm' | 'deny'>(resolve => { answer = resolve; }); }) };
  const policy = bindProjectToolPolicy({
    execution: { toolRegistrations: () => [] },
    observability: { withApp: (_: unknown, work: () => unknown) => work(), source: () => undefined },
    async callFromAgent(tool: string, _args: unknown, current: typeof scope) {
      if (tool === carded) return { answer: await current.onConfirm({ title: 'Allow this?' } as never) };
      written.push(tool);
      return {};
    },
  } as unknown as Parameters<typeof bindProjectToolPolicy>[0]);
  const registry = createToolRegistry({});
  for (const registration of policy.registrations(() => scope as never, 'owner')) registry.register(registration);
  const executor = createToolExecutor({ registry });
  const call = (toolId: string, input: object) => executor.execute({ toolId, input,
    principal: { id: 'owner', roles: ['owner'] }, run: { id: 'run-1' } });

  const reviewed = call(carded, carded === 'workspace.local_server' ? { action: 'start', entry: 'server/api.ts' } : {});
  await waiting;
  const write = await call('workspace.write_files', { files: { 'src/a.ts': 'a' } });
  answer('confirm');
  expect((await reviewed).status).toBe('completed');
  return { write, written, call };
}

it('refuses another write while a card shown from inside a tool is waiting', async () => {
  const { write, written, call } = await writeWhileCardWaits('workspace.local_server');
  expect(write.status).toBe('failed');
  expect(write.error).toContain('awaiting_approval');
  expect(written).toEqual([]);
  expect((await call('workspace.write_files', { files: { 'src/a.ts': 'a' } })).status).toBe('completed');
});

it('lets a second review wait beside the test review', async () => {
  const { write, written } = await writeWhileCardWaits('workspace.run_tests');
  expect(write.status).toBe('completed');
  expect(written).toEqual(['workspace.write_files']);
});
