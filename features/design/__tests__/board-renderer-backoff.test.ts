import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useBoardRenderer } from '../src/react/board-renderer.hooks';
import type { DesignHost } from '../src/react/ports';

const effects = vi.hoisted(() => [] as (() => void | (() => void))[]);
vi.mock('react', () => ({
  useEffect: (effect: () => void | (() => void)) => { effects.push(effect); },
  useRef: <T>(current: T) => ({ current }),
}));
vi.mock('../src/react/capture', () => ({ captureScreen: vi.fn(), measureScreen: vi.fn() }));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('slows its capture poll while the server is down and speeds up again on the first success', async () => {
  const poll = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
  useBoardRenderer('app-one', 'board-one', undefined, { tools: poll, transport: {} } as unknown as DesignHost);
  const stops = effects.splice(0).map(effect => effect());

  await vi.advanceTimersByTimeAsync(60_000);
  // At the fixed 350 ms interval this was 172 calls.
  expect(poll.mock.calls.length).toBeGreaterThan(10);
  expect(poll.mock.calls.length).toBeLessThan(20);

  poll.mockResolvedValue(null);
  await vi.advanceTimersByTimeAsync(5_000);
  poll.mockClear();
  await vi.advanceTimersByTimeAsync(3_500);
  expect(poll).toHaveBeenCalledTimes(10);
  stops.forEach(stop => stop?.());
});
