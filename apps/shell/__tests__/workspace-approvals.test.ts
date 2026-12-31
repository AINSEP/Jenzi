import { expect, test, vi } from 'vitest';
import { mergeApprovalSources } from '@jini-ai/agent-door';
import { createWorkspaceApprovals } from '../server/workspace-approvals.ts';

const signal = new AbortController().signal;
const render = (windowId: string) => ({ type: 'confirmation' as const, token: 'card', html: windowId });
const card = { title: 'Delete files?' };

test('rebind moves the window off the old app’s cards and onto the new app’s cards', async () => {
  const approvals = createWorkspaceApprovals('owner');
  const first = vi.fn();
  const second = vi.fn();
  const stop = await approvals.watch({ appId: 'old', windowId: 'viewer', signal, send: first });
  await approvals.set('old-card', { appId: 'old', windowId: 'initiator', signal, render, card, answer: vi.fn() });
  expect(first).toHaveBeenLastCalledWith([render('viewer')]);

  const stopNew = await approvals.watch({ appId: 'new', windowId: 'viewer', signal, send: second });
  expect(first).toHaveBeenLastCalledWith([]);
  await expect(approvals.answer('old-card', { windowId: 'viewer', decision: 'approve' })).rejects.toThrow(/not active/);
  await approvals.set('new-card', { appId: 'new', windowId: 'other', signal, render, card, answer: vi.fn() });
  expect(second).toHaveBeenLastCalledWith([render('viewer')]);
  stop();
  stopNew();
  approvals.delete('old-card');
  approvals.delete('new-card');
});

test('Jini’s test switch enables agent responses and leaves an off card available to its owner', async () => {
  const approvals = createWorkspaceApprovals('owner');
  const answer = vi.fn();
  const audit = vi.spyOn(console, 'info').mockImplementation(() => {});
  try {
    const offer = (token: string) => approvals.set(token, { windowId: 'viewer', signal, render, card, answer });
    await offer('off-card');
    const off = mergeApprovalSources([approvals.approvals]);
    const [offCard] = await off.list();
    expect(await off.answer({ id: offCard!.id, decision: 'approve' })).toMatchObject({
      accepted: false, code: 'ALLOW_AGENT_SELF_APPROVAL_DISABLED',
    });
    expect(answer).not.toHaveBeenCalled();
    await approvals.answer('off-card', { windowId: 'viewer', decision: 'deny' });
    approvals.delete('off-card');

    await offer('on-card');
    const on = mergeApprovalSources([approvals.approvals], { dev: true, testProfile: true });
    const [onCard] = await on.list();
    expect(await on.answer({ id: onCard!.id, decision: 'approve' })).toMatchObject({ accepted: true });
    expect(audit.mock.calls.map(([, fields]) => fields.respondedBy)).toEqual(['owner', 'agent']);
    approvals.delete('on-card');
  } finally {
    audit.mockRestore();
  }
});

test('an agent cannot approve a send card with self-approval off', async () => {
  const approvals = createWorkspaceApprovals('owner');
  const answer = vi.fn();
  await approvals.set('send-card', {
    windowId: 'viewer', signal, render, card: { title: 'Send message?' }, answer,
  });
  try {
    const agent = mergeApprovalSources([approvals.approvals]);
    const [send] = await agent.list();
    expect(send).toMatchObject({ title: 'Send message?', humanOnly: true });
    expect(await agent.answer({ id: send!.id, decision: 'approve' })).toMatchObject({
      accepted: false, code: 'ALLOW_AGENT_SELF_APPROVAL_DISABLED',
    });
    expect(answer).not.toHaveBeenCalled();
  } finally {
    approvals.delete('send-card');
  }
});

test.each(['approve', 'deny'])('a new app review survives a gap between subscriptions and accepts %s', async decision => {
  const approvals = createWorkspaceApprovals('owner');
  const answer = vi.fn();
  const send = vi.fn();
  const initial = await approvals.watch({ appId: 'first', windowId: 'viewer', signal, send });
  initial();
  const stop = await approvals.watch({ appId: 'old', windowId: 'viewer', signal, send });
  stop();
  await approvals.set('card', { appId: 'new', windowId: 'viewer', signal, render, card, answer });
  const disconnect = await approvals.watch({ appId: 'new', windowId: 'viewer', signal, send });
  try {
    expect(send).toHaveBeenLastCalledWith([render('viewer')]);
    expect(answer).not.toHaveBeenCalled();
    const input = { windowId: 'viewer', decision };
    await approvals.answer('card', input);
    expect(answer).toHaveBeenCalledExactlyOnceWith(input);
  } finally {
    disconnect();
    approvals.delete('card');
  }
});

test('a connected window on no app still gets an app review', async () => {
  const approvals = createWorkspaceApprovals('owner');
  const send = vi.fn();
  const disconnect = await approvals.watch({ windowId: 'viewer', signal, send });
  try {
    await approvals.set('card', { appId: 'new', windowId: 'viewer', signal, render, card, answer: vi.fn() });
    expect(send).toHaveBeenLastCalledWith([render('viewer')]);
  } finally {
    disconnect();
    approvals.delete('card');
  }
});
