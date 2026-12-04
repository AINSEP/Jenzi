/**
 * `startProjectProcess`/`terminateProjectProcess` against real OS processes — no mocks. The full
 * `apps/server` daemon is exercised once, end to end (spawn → discoverable → terminated → port
 * freed); the SIGKILL re-proof discipline is exercised against lightweight dummy processes so the
 * suite stays fast while still using real `ps`/`kill` behaviour rather than stubs.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isProcessAlive } from '@jini-ai/sidecar';
import { afterEach, describe, expect, it } from 'vitest';

import { discoverLiveDaemon } from '../src/daemon-discovery.ts';
import { buildIdentityArgs } from '../src/project-identity.ts';
import { allocateProjectPort, isPortFree } from '../src/project-ports.ts';
import { startProjectProcess, terminateProjectProcess } from '../src/project-process.ts';
import { killDummyProcess, spawnDummyProcess, waitForExit, waitUntilReady } from './helpers/dummy-process.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('startProjectProcess / terminateProjectProcess (real apps/server daemon)', () => {
  let projectDir: string;

  afterEach(async () => {
    if (projectDir !== undefined) await rm(projectDir, { recursive: true, force: true });
  });

  it('boots a real daemon, makes it discoverable, then cleanly stops it and frees the port', async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'jenzi-project-process-test-'));
    const port = await allocateProjectPort();
    const id = 'integration-project';

    const started = await startProjectProcess({ id, port, projectDir, repoRoot });
    expect(started.pid).toBeGreaterThan(0);
    expect(isProcessAlive(started.pid)).toBe(true);

    const live = await discoverLiveDaemon({ dataDir: projectDir });
    expect(live).not.toBeNull();
    expect(live?.record.pid).toBe(started.pid);

    const stopped = await terminateProjectProcess(started.pid, { id, port });
    expect(stopped).toBe(true);
    expect(isProcessAlive(started.pid)).toBe(false);
    await expect(isPortFree(port)).resolves.toBe(true);
  }, 30_000);

  it('rejects when the daemon never becomes discoverable within the ready timeout', async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'jenzi-project-process-test-'));
    // A nonexistent node binary fails to spawn a real daemon at all, which is the cheapest reliable
    // way to force the never-ready path without waiting out the full 20s timeout for a real hang.
    await expect(
      startProjectProcess({
        id: 'will-not-start',
        port: await allocateProjectPort(),
        projectDir,
        repoRoot,
        env: { ...process.env, JENZI_NODE_BIN: '/nonexistent/node-binary-for-tests' },
      }),
    ).rejects.toThrow();
  }, 30_000);
});

describe('terminateProjectProcess (dummy processes — the SIGKILL re-proof discipline)', () => {
  const spawned: ReturnType<typeof spawnDummyProcess>[] = [];

  afterEach(async () => {
    await Promise.all(spawned.splice(0).map(killDummyProcess));
  });

  it('stops a process that responds to SIGTERM without ever escalating to SIGKILL', async () => {
    const identity = { id: 'graceful', port: 41200 };
    const child = spawnDummyProcess({ extraArgs: buildIdentityArgs(identity) });
    spawned.push(child);
    await waitUntilReady(child);

    const result = await terminateProjectProcess(child.pid!, identity, 2_000);
    expect(result).toBe(true);
    await waitForExit(child);
    expect(isProcessAlive(child.pid!)).toBe(false);
  });

  it('escalates to SIGKILL when the process survives SIGTERM and identity re-proves', async () => {
    const identity = { id: 'stubborn-but-ours', port: 41201 };
    const child = spawnDummyProcess({ ignoreSigterm: true, extraArgs: buildIdentityArgs(identity) });
    spawned.push(child);
    await waitUntilReady(child);

    const result = await terminateProjectProcess(child.pid!, identity, 300);
    expect(result).toBe(true);
    expect(isProcessAlive(child.pid!)).toBe(false);
  });

  it('refuses to SIGKILL a process that survives SIGTERM but fails the re-proof — the recycled-pid case', async () => {
    // This is the exact hazard `20-tovu-runner-app-registry-prior-art.md` §3.5 names: enough real
    // time elapses in the grace window that the pid could now belong to someone else. Here it
    // belongs to a real, live process that simply never carried this project's identity, standing
    // in for "the OS recycled this pid onto an unrelated process" — the observable effect is
    // identical from `terminateProjectProcess`'s point of view, since it only ever asks the process
    // for its own argv.
    const identity = { id: 'expected-project', port: 41202 };
    const child = spawnDummyProcess({ ignoreSigterm: true, extraArgs: ['--not-a-jenzi-project'] });
    spawned.push(child);
    await waitUntilReady(child);

    const result = await terminateProjectProcess(child.pid!, identity, 300);
    expect(result).toBe(false);
    // The load-bearing assertion: still alive. A SIGKILL must never have been sent.
    expect(isProcessAlive(child.pid!)).toBe(true);
  });

  it('treats an already-dead pid as already stopped', async () => {
    const child = spawnDummyProcess({});
    const pid = child.pid!;
    await killDummyProcess(child);
    expect(isProcessAlive(pid)).toBe(false);

    await expect(terminateProjectProcess(pid, { id: 'irrelevant', port: 1 })).resolves.toBe(true);
  });
});
