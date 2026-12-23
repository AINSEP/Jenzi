import { expect, test } from 'vitest';
import { closeVite } from '../server/close-vite.mjs';

test('closing does not wait for ever on an optimizer that never goes idle', async () => {
  const lines: string[] = [];
  let closed = false;
  const server = {
    environments: { client: { depsOptimizer: { scanProcessing: new Promise<void>(() => {}) } } },
    close: async () => { closed = true; },
  };
  await closeVite(server as unknown as Parameters<typeof closeVite>[0], { idleLimitMs: 20, log: line => lines.push(line) });
  expect(closed).toBe(true);
  expect(lines).toEqual([expect.stringContaining('client')]);
});
