import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

import { allocateProjectPort, isPortFree } from '../src/project-ports.ts';

describe('allocateProjectPort', () => {
  it('returns a port that is actually bindable right now', async () => {
    const port = await allocateProjectPort();
    expect(port).toBeGreaterThan(0);
    expect(port).toBeLessThanOrEqual(65_535);
    await expect(isPortFree(port)).resolves.toBe(true);
  });

  it('never hands out the same port twice across many concurrent allocations', async () => {
    // Adversarial aggregate case: N callers racing `allocateProjectPort` in the same tick is
    // exactly the scenario the shared `reservedPorts` set (this module's header) exists for —
    // without it, two ephemeral-port probes could both observe the same OS-free port before
    // either one's caller records it.
    const ports = await Promise.all(Array.from({ length: 25 }, () => allocateProjectPort()));
    expect(new Set(ports).size).toBe(ports.length);
  });
});

describe('isPortFree', () => {
  it('reports true for a port nothing is listening on', async () => {
    const port = await allocateProjectPort();
    await expect(isPortFree(port)).resolves.toBe(true);
  });

  it('reports false for a port a real process is listening on', async () => {
    const server = net.createServer();
    const port = await new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (typeof address === 'object' && address !== null) resolve(address.port);
        else reject(new Error('no port'));
      });
    });

    try {
      await expect(isPortFree(port)).resolves.toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
