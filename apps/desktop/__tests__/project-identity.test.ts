/**
 * The argv identity proof is the single safety property every destructive path in this app
 * depends on (`project-supervisor.ts`'s header). These tests exercise it against real OS processes
 * — never mocked `ps`/`lsof` output — because the whole point of the proof is what a REAL process's
 * command line looks like.
 */
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

import {
  buildIdentityArgs,
  findPortListenerPid,
  isProjectProcess,
  readProcessCommand,
} from '../src/project-identity.ts';
import { killDummyProcess, spawnDummyProcess, waitUntilReady } from './helpers/dummy-process.ts';

describe('buildIdentityArgs', () => {
  it('produces the two documented argv tokens in order', () => {
    expect(buildIdentityArgs({ id: 'abc-123', port: 4321 })).toEqual([
      '--jenzi-project-id=abc-123',
      '--jenzi-project-port=4321',
    ]);
  });
});

describe('readProcessCommand / isProjectProcess (real processes)', () => {
  const spawned: ReturnType<typeof spawnDummyProcess>[] = [];

  afterEach(async () => {
    await Promise.all(spawned.splice(0).map(killDummyProcess));
  });

  it('reads a real process command line back, including trailing argv', async () => {
    const identity = { id: 'proj-read', port: 41111 };
    const child = spawnDummyProcess({ extraArgs: buildIdentityArgs(identity) });
    spawned.push(child);
    await waitUntilReady(child);

    const command = readProcessCommand(child.pid!);
    expect(command).toBeDefined();
    expect(command).toContain('--jenzi-project-id=proj-read');
    expect(command).toContain('--jenzi-project-port=41111');
  });

  it('returns undefined for a pid that does not exist', async () => {
    // A pid this large is out of range on macOS's default `kern.maxproc`, and `ps` warns about it
    // on stderr (harmless, but noisy) rather than just reporting "no such process" — using a real,
    // just-exited pid instead gets the same "does not exist" answer without that noise.
    const child = spawnDummyProcess({});
    const pid = child.pid!;
    await killDummyProcess(child);

    expect(readProcessCommand(pid)).toBeUndefined();
  });

  it('confirms identity when both argv tokens are present', async () => {
    const identity = { id: 'proj-match', port: 41112 };
    const child = spawnDummyProcess({ extraArgs: buildIdentityArgs(identity) });
    spawned.push(child);
    await waitUntilReady(child);

    expect(isProjectProcess(child.pid!, identity)).toBe(true);
  });

  it('refuses identity when the id does not match — the recycled-pid hazard', async () => {
    // This is the shape of a recycled pid: a real, live process exists, but it is not the one the
    // registry believes it is. `isProjectProcess` must say so from argv alone, with no exception.
    const child = spawnDummyProcess({ extraArgs: buildIdentityArgs({ id: 'someone-else', port: 41113 }) });
    spawned.push(child);
    await waitUntilReady(child);

    expect(isProjectProcess(child.pid!, { id: 'proj-match', port: 41113 })).toBe(false);
  });

  it('refuses identity when the port does not match, even with the right id', async () => {
    const child = spawnDummyProcess({ extraArgs: buildIdentityArgs({ id: 'proj-match', port: 9999 }) });
    spawned.push(child);
    await waitUntilReady(child);

    expect(isProjectProcess(child.pid!, { id: 'proj-match', port: 41114 })).toBe(false);
  });

  it('refuses identity for a process carrying no identity argv at all', async () => {
    const child = spawnDummyProcess({});
    spawned.push(child);
    await waitUntilReady(child);

    expect(isProjectProcess(child.pid!, { id: 'proj-match', port: 41115 })).toBe(false);
  });
});

describe('findPortListenerPid (real listeners)', () => {
  const spawned: ReturnType<typeof spawnDummyProcess>[] = [];
  const servers: net.Server[] = [];

  afterEach(async () => {
    await Promise.all(spawned.splice(0).map(killDummyProcess));
    await Promise.all(
      servers.splice(0).map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
          }),
      ),
    );
  });

  async function allocateFreePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address();
        const port = typeof address === 'object' && address !== null ? address.port : undefined;
        probe.close(() => (port === undefined ? reject(new Error('no port')) : resolve(port)));
      });
    });
  }

  it('finds the pid of a real process listening on the port', async () => {
    const port = await allocateFreePort();
    const child = spawnDummyProcess({ listenPort: port });
    spawned.push(child);
    await waitUntilReady(child);

    expect(findPortListenerPid(port)).toBe(child.pid);
  });

  it('returns undefined when nothing listens on the port', async () => {
    const port = await allocateFreePort();
    expect(findPortListenerPid(port)).toBeUndefined();
  });
});
