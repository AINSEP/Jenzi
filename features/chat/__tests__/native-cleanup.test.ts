import { afterEach, expect, test, vi } from 'vitest';
import { waitForNativeExit } from '../src/server/native-cleanup.ts';

afterEach(() => { vi.useRealTimers(); });

test('an observed native child exit releases the join deadline immediately', async () => {
  vi.useFakeTimers();
  const child = Promise.withResolvers<void>();
  const joining = waitForNativeExit(child.promise, 10_000);
  expect(vi.getTimerCount()).toBe(1);
  child.resolve();
  await expect(joining).resolves.toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

test('a native child that has not exited still reaches its join deadline', async () => {
  vi.useFakeTimers();
  const child = Promise.withResolvers<void>();
  const joining = waitForNativeExit(child.promise, 10_000);
  await vi.advanceTimersByTimeAsync(10_000);
  await expect(joining).resolves.toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});
