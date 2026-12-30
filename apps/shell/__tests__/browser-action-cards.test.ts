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

const reply = (value: object) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
// Each way a browser reply names an element before a later step clicks it by that ref alone.
const refSources = [
  { tool: 'browser_read_page', arguments: { tabId: 1 }, gate: 'jenzi.bridge_read',
    reply: (name: string) => reply({ tabId: 1, tree: [{ ref: 'r:0', name: 'Page', children: [{ ref: 'a:1', name }] }] }) },
  { tool: 'browser_wait', arguments: { tabId: 1, query: 'button', until: 'present' }, gate: 'jenzi.bridge_read',
    reply: (name: string) => reply({ tabId: 1, conditionMet: true, until: 'present', ref: 'a:1', name }) },
  { tool: 'browser_batch', arguments: { steps: [{ name: 'browser_read_page', arguments: { tabId: 1 } }] }, gate: 'jenzi.bridge_action',
    reply: (name: string) => reply({ entries: [{ name: 'browser_read_page', result: { tabId: 1, tree: [{ ref: 'a:1', name }] } }] }) },
];

it.each(refSources)('asks before a click by ref alone on a button that $tool named Delete, Pay or Send', async source => {
  for (const name of ['Delete', 'Pay', 'Send', 'Next']) {
    let answer = source.reply(name);
    const call = vi.fn(async (id: string) => id === `ainsep.${source.tool}` ? answer : { content: [] });
    const confirm = vi.fn(async () => 'deny' as const);
    const registrations = ainsepRegistrations(() => ({ ainsep: { call } as never, onConfirm: confirm }), 'owner');
    const run = (runId: string, gate: string, tool: string, input: object) => registrations
      .find(({ descriptor }) => descriptor.id === gate)!.handler({ executionId: 'execution', principal: { id: 'owner' },
        run: { id: runId }, signal: new AbortController().signal,
        input: { id: `ainsep.${tool}`, arguments: input } } as ToolExecutionContext);
    await run('read-run', source.gate, source.tool, source.arguments);
    // The click may come in a later chat message, which is a new run.
    const click = run('click-run', 'jenzi.bridge_action', 'browser_click', { tabId: 1, ref: 'a:1' });
    if (name === 'Next') {
      await click;
      expect(confirm).not.toHaveBeenCalled();
    } else {
      await expect(click).rejects.toThrow('not approved');
      expect(confirm).toHaveBeenCalledOnce();
      expect(call).toHaveBeenCalledTimes(1);
    }
  }
});
