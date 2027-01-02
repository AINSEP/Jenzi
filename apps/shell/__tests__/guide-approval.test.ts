import { appEntryRegistrations } from '@jenzi/app-backend/server/tools';
import type { ToolExecutionContext, ToolRegistration } from '@jini-ai/core';
import { expect, it, vi } from 'vitest';
import { askIntegrationOwner } from '../server/composition/integration-confirmation.ts';
import { ApprovalExpired } from '../server/tool-approval.ts';
import { withGuideApproval } from '../server/composition/guide-approval.ts';

it('waits for owner approval before sending and runs ordinary writes directly', async () => {
  const context: ToolExecutionContext = {
    executionId: 'execution', principal: { id: 'owner' }, run: { id: 'run' },
    input: { message: 'Draft for review' }, signal: new AbortController().signal,
  };
  const delivered: unknown[] = [];
  const execute = vi.fn(async (request: ToolExecutionContext) => {
    delivered.push(request.input);
    return 'done';
  });
  const registration: ToolRegistration = {
    descriptor: { id: 'guide_test', readOnly: false },
    handler: execute, policy: { authorize: () => 'allow' },
  };
  const confirm = vi.fn(async (): Promise<'deny' | 'confirm'> => 'deny');
  const send = withGuideApproval(registration, ['send'], 'owner', () => confirm);
  await expect(send.handler(context)).rejects.toThrow('not approved');
  expect(confirm).toHaveBeenCalledOnce();
  expect(execute).not.toHaveBeenCalled();
  expect(delivered).toEqual([]);
  confirm.mockResolvedValueOnce('confirm');
  await expect(send.handler(context)).resolves.toBe('done');
  expect(confirm).toHaveBeenCalledTimes(2);

  expect(delivered).toEqual([{ message: 'Draft for review' }]);
  const write = withGuideApproval(registration, ['write'], 'owner', () => confirm);
  await expect(write.handler(context)).resolves.toBe('done');
  expect(confirm).toHaveBeenCalledTimes(2);
});

it('runs an ordinary guide edit even when its descriptor requests confirmation', async () => {
  const execute = vi.fn(async () => 'done');
  const confirm = vi.fn(async () => 'deny' as const);
  const edit = withGuideApproval({
    descriptor: { id: 'save_draft', requiresConfirmation: true,
      metadata: { approval: { class: 'edit', confirmation: 'policy' } } },
    handler: execute, policy: { authorize: () => 'allow' },
  }, ['write'], 'owner', () => confirm);
  await expect(edit.handler({ executionId: 'execution', principal: { id: 'owner' }, run: { id: 'run' },
    input: {}, signal: new AbortController().signal })).resolves.toBe('done');
  expect(confirm).not.toHaveBeenCalled();
  expect(execute).toHaveBeenCalledOnce();
});

it('shows every new field on the approval card for a published record', async () => {
  const confirm = vi.fn(async (_card: { details: { label: string; value: string }[] }): Promise<'deny' | 'confirm'> => 'deny');
  const entry = { id: 'entry', version: 1, status: 'published', title: 'Keyboard' };
  const entries = (run: (ownerId: string, deps: never) => unknown) =>
    run('owner', { workspaceId: 'app', entryRepo: { findById: async () => entry } } as never);
  const update = appEntryRegistrations(() => ({ appId: 'app', entries: () => entries as never, onConfirm: confirm }), 'owner')
    .find(({ descriptor }) => descriptor.id === 'collections_entry_update')!;
  const fieldsJson = { note: 'x'.repeat(600), last: 'visible' };
  await update.handler({ executionId: 'execution', principal: { id: 'owner' }, run: { id: 'run' },
    input: { id: 'entry', expectedVersion: 1, fieldsJson }, signal: new AbortController().signal });
  expect(confirm.mock.calls[0]![0].details).toContainEqual({ label: 'New fields', value: JSON.stringify(fieldsJson) });
});

it('preserves an expired owner card as an expiry for external tools', async () => {
  const context = { principal: { id: 'owner' }, signal: new AbortController().signal };
  const confirm = vi.fn(async () => { throw new ApprovalExpired(); });
  await expect(askIntegrationOwner(context, { title: 'Review external tool', details: [] }, 'owner', confirm))
    .resolves.toEqual({ confirmed: false, reason: 'expired' });
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ toolSignal: context.signal }));
});

it.each([
  { id: 'table_operation', input: { operation: 'delete' }, card: true },
  { id: 'generate_media', input: {}, card: true },
  { id: 'render_asset', input: {}, card: true, sideEffects: 'spends-money' as const },
  { id: 'post_announcement', input: {}, card: true },
  { id: 'send_message', input: {}, card: true },
  { id: 'table_operation', input: { operation: 'update' }, card: false },
  { id: 'save_draft', input: {}, card: false },
])('reviews installed tool $id with $input according to its action', async ({ id, input, card, sideEffects }) => {
  const execute = vi.fn(async () => 'done');
  const confirm = vi.fn(async () => 'deny' as const);
  const registration = withGuideApproval({
    descriptor: { id, readOnly: false, sideEffects },
    handler: execute, policy: { authorize: () => 'allow' },
  }, undefined, 'owner', () => confirm);
  const result = registration.handler({ executionId: 'execution', principal: { id: 'owner' },
    run: { id: 'run' }, input, signal: new AbortController().signal });
  if (card) {
    await expect(result).rejects.toThrow('not approved');
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      description: id, details: expect.arrayContaining([{ label: 'Tool', value: id }]),
    }));
  }
  else await expect(result).resolves.toBe('done');
  expect(confirm).toHaveBeenCalledTimes(card ? 1 : 0);
  expect(execute).toHaveBeenCalledTimes(card ? 0 : 1);
});

it('leaves a collection draft unpublished when its publication card is declined', async () => {
  const confirm = vi.fn(async () => 'deny' as const);
  const entry = { id: 'entry', version: 1, status: 'draft', title: 'Keyboard' };
  const entries = vi.fn((run: (ownerId: string, deps: never) => unknown) =>
    run('owner', { workspaceId: 'app', entryRepo: { findById: async () => entry } } as never));
  const publish = appEntryRegistrations(() => ({ appId: 'app', entries: () => entries as never, onConfirm: confirm }), 'owner')
    .find(({ descriptor }) => descriptor.id === 'collections_entry_publish')!;
  await expect(publish.handler({ executionId: 'execution', principal: { id: 'owner' }, run: { id: 'run' },
    input: { id: 'entry', expectedVersion: 1 }, signal: new AbortController().signal })).resolves.toEqual({ approved: false });
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Publish this record?' }));
  expect(entries).toHaveBeenCalledOnce();
});

it('unpublishes an existing collection record without an action card', async () => {
  const confirm = vi.fn(async () => 'deny' as const);
  const entry = { id: 'entry', type: 'records', slug: 'keyboard', version: 1, status: 'published',
    title: 'Keyboard', fieldsJson: { ext: { site: { quantity: 7 } } }, publishedAt: '2026-01-01T00:00:00.000Z' };
  const save = vi.fn(async () => {});
  const deps = { workspaceId: 'app', authorize: async () => ({ allowed: true }),
    clock: { nowMs: () => 1 }, idGen: { newId: () => 'event' }, contentTypeRepo: { findByKey: async () => null },
    entryRepo: {
      findById: async () => entry, save, appendRevision: async () => {},
      transaction: async ({ fn }: { fn: () => Promise<unknown> }) => fn(),
    },
    outbox: { enqueue: async () => {} },
  };
  const entries = (run: (ownerId: string, deps: unknown) => unknown) => run('owner', deps);
  const unpublish = appEntryRegistrations(() => ({ appId: 'app', entries: () => entries as never, onConfirm: confirm }), 'owner')
    .find(({ descriptor }) => descriptor.id === 'collections_entry_unpublish')!;
  const result = await unpublish.handler({ executionId: 'execution', principal: { id: 'owner' }, run: { id: 'run' },
    input: { id: entry.id, expectedVersion: entry.version }, signal: new AbortController().signal });
  expect(confirm).not.toHaveBeenCalled();
  expect(save).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ entry: { ...entry, status: 'unpublished', version: 2 } });
});
