import { expect, it, vi } from 'vitest';
import { dispatch } from '../server/dispatch.ts';

it('reports a submission that failed', async () => {
  const report = vi.fn();
  const plan = { effect: 'draft', build: { buildHash: 'hash', buildNumber: 1 },
    state: { appId: 'app', store: 'play', credential: { accountRef: 'account', revision: '1' } } };
  const host = { read: vi.fn(), browser: vi.fn(), submit: async () => { throw new Error('refused'); } };
  await dispatch({ plan: plan as never, requestId: 'request' }, host, async () => 'key', async next => next, report);
  expect(report).toHaveBeenCalledOnce();
});
