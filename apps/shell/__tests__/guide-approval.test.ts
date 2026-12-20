import type { ToolExecutionContext, ToolRegistration } from '@jini-ai/core';
import { expect, it, vi } from 'vitest';
import { withGuideApproval } from '../server/composition/guide-approval.ts';

it('waits for owner approval before sending and runs ordinary writes directly', async () => {
  const context: ToolExecutionContext = {
    executionId: 'execution', principal: { id: 'owner' }, run: { id: 'run' },
    input: {}, signal: new AbortController().signal,
  };
  const execute = vi.fn(async () => 'done');
  const registration: ToolRegistration = {
    descriptor: { id: 'guide_test', readOnly: false },
    handler: execute, policy: { authorize: () => 'allow' },
  };
  const confirm = vi.fn(async (): Promise<'deny' | 'confirm'> => 'deny');
  const send = withGuideApproval(registration, ['send'], 'owner', () => confirm);
  await expect(send.handler(context)).rejects.toThrow('not approved');
  expect(confirm).toHaveBeenCalledOnce();
  expect(execute).not.toHaveBeenCalled();
  confirm.mockResolvedValueOnce('confirm');
  await expect(send.handler(context)).resolves.toBe('done');
  expect(confirm).toHaveBeenCalledTimes(2);

  const write = withGuideApproval(registration, ['write'], 'owner', () => confirm);
  await expect(write.handler(context)).resolves.toBe('done');
  expect(confirm).toHaveBeenCalledTimes(2);
});
