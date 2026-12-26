import { expect, it, vi } from 'vitest';
import { reviewTool } from '../server/tool-approval.ts';

// Another window or chat can replace a plugin while its removal card waits for an answer.
it('refuses a yes when the item on the card changed before the owner answered', async () => {
  let version = '1.0.0';
  const states = vi.fn();
  const review = () => reviewTool('plugins.remove',
    { input: { id: 'notes' }, signal: new AbortController().signal } as never, { onApprovalStateChange: states } as never,
    { windowId: 'window', onConfirm: async () => { version = '2.0.0'; return 'confirm' as const; } } as never,
    async () => ({ title: 'Remove this plugin?', details: [{ label: 'Plugin', value: `Notes ${version}` }] }));
  await expect(review()).rejects.toThrow('changed after the card was shown');
  expect(states).not.toHaveBeenCalledWith({ pending: false, decision: 'approved' });
});

it('accepts a yes when the item is as the card showed it', async () => {
  const states = vi.fn();
  await reviewTool('plugins.remove', { input: { id: 'notes' }, signal: new AbortController().signal } as never,
    { onApprovalStateChange: states } as never, { windowId: 'window', onConfirm: async () => 'confirm' as const } as never,
    async () => ({ title: 'Remove this plugin?', details: [{ label: 'Plugin', value: 'Notes 1.0.0' }] }));
  expect(states).toHaveBeenLastCalledWith({ pending: false, decision: 'approved' });
});
