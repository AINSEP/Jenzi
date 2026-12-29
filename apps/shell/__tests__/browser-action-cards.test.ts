import type { ToolExecutionContext } from '@jini-ai/core';
import { expect, it, vi } from 'vitest';
import { ainsepRegistrations } from '../server/ainsep-tools.ts';

it('asks before a browser step that deletes, spends, posts or sends, and runs other steps directly', async () => {
  const call = vi.fn(async () => ({ content: [] }));
  const confirm = vi.fn(async (): Promise<'confirm' | 'deny'> => 'deny');
  const ainsep = { call };
  const action = ainsepRegistrations(() => ({ ainsep: ainsep as never, onConfirm: confirm }), 'owner')
    .find(({ descriptor }) => descriptor.id === 'jenzi.bridge_action')!;
  const click = (action_summary: string) => action.handler({ executionId: 'execution', principal: { id: 'owner' },
    run: { id: 'run' }, signal: new AbortController().signal,
    input: { id: 'ainsep.browser_click', arguments: { tabId: 1, ref: 'a:1', action_summary } } } as ToolExecutionContext);

  await click('Click Next');
  await click('Click Sign in');
  expect(confirm).not.toHaveBeenCalled();
  expect(call).toHaveBeenCalledTimes(2);
  for (const summary of ['Click Delete', 'Click Send', 'Click Buy now', 'Click Post']) {
    await expect(click(summary)).rejects.toThrow('not approved');
  }
  expect(confirm).toHaveBeenCalledTimes(4);
  expect(call).toHaveBeenCalledTimes(2);
  confirm.mockResolvedValueOnce('confirm');
  await click('Click Delete');
  expect(confirm).toHaveBeenCalledTimes(5);
  expect(call).toHaveBeenCalledTimes(3);
});

it('checks protected actions even through the advertised read-only browser route', async () => {
  const call = vi.fn(async () => ({ content: [] }));
  const confirm = vi.fn(async () => 'deny' as const);
  const read = ainsepRegistrations(() => ({ ainsep: { call } as never, onConfirm: confirm }), 'owner')
    .find(({ descriptor }) => descriptor.id === 'jenzi.bridge_read')!;
  const context = { executionId: 'execution', principal: { id: 'owner' }, run: { id: 'run' },
    signal: new AbortController().signal };
  await read.handler({ ...context, input: { id: 'ainsep.browser_snapshot', arguments: { tabId: 1 } } });
  expect(confirm).not.toHaveBeenCalled();
  await expect(read.handler({ ...context, input: { id: 'ainsep.browser_click',
    arguments: { tabId: 1, ref: 'a:1', action_summary: 'Click Send' } } })).rejects.toThrow('not approved');
  expect(confirm).toHaveBeenCalledOnce();
  expect(call).toHaveBeenCalledTimes(1);
});
