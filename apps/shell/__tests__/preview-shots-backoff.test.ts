import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { usePreviewShots } from '../src/composition/slices/preview-shots';
import { invoke } from '../src/shared/api';

const effects = vi.hoisted(() => [] as (() => () => void)[]);
vi.mock('react', () => ({ useEffect: (effect: () => () => void) => { effects.push(effect); } }));
vi.mock('../src/shared/api', () => ({ invoke: vi.fn(), shellWindowId: () => 'window-one' }));
vi.mock('../src/app/page-context', () => ({ readPageContext: () => ({ appId: '0f8fad5b-d9cb-469f-a165-70867728950e' }) }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', {});
  vi.stubGlobal('document', { querySelectorAll: () => [] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test('slows its heartbeat while the server is down and speeds up again on the first success', async () => {
  const poll = vi.mocked(invoke);
  poll.mockRejectedValue(new TypeError('Failed to fetch'));
  usePreviewShots(() => {});
  const stop = effects.pop()!();

  await vi.advanceTimersByTimeAsync(60_000);
  // At the fixed 500 ms interval this was 121 calls.
  expect(poll.mock.calls.length).toBeGreaterThan(10);
  expect(poll.mock.calls.length).toBeLessThan(20);

  poll.mockResolvedValue(null as never);
  await vi.advanceTimersByTimeAsync(5_000);
  poll.mockClear();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(poll).toHaveBeenCalledTimes(10);
  stop();
});
