/**
 * @file Spawning, observing and reliably stopping one child process.
 *
 * Purpose:
 * The E2B adapter gets process management from the microVM: `commands.run(..., {background:true})`
 * returns a handle, and whatever it forgets to kill dies with the VM. There is no VM here. A dev
 * server this driver loses track of holds a port on the user's own machine until they reboot —
 * `core/ports.ts:205-215` calls that out by name as the reason `teardown` is "a hard requirement,
 * not a nice-to-have". Everything in this file exists to make that guarantee true.
 *
 * Two decisions carry that weight:
 *
 *  - **`detached: true`, and signals go to the process *group*.** `npm run dev` is a shell script
 *    that spawns `vite`, which is the process actually holding the port. Killing the direct child
 *    reaps `npm` and leaves `vite` running and unreachable. Making the child a group leader and
 *    signalling `-pid` reaps the whole tree. This is the same technique the reuse plan credits in
 *    Tovu's `daemon-supervisor.ts`, applied one layer down.
 *  - **SIGTERM, then SIGKILL after a grace window, and `stop()` resolves only once the process has
 *    actually gone.** `ProcessHandle.kill`'s contract is "Resolves once it has actually stopped"
 *    (`core/ports.ts:125`), which a fire-and-forget `child.kill()` does not satisfy — it returns
 *    the instant the signal is delivered, and a caller that immediately reused the port would race
 *    a process still shutting down.
 *
 * Known limit, stated rather than discovered later: process-group signalling is POSIX. On Windows
 * `detached` does not create a signalable group and `process.kill(-pid)` fails; the fallback path
 * below signals the direct child only, which does not reap `vite`. This driver is developed and
 * tested on macOS/Linux; Windows support is not claimed.
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

import type { CommandResult, ProcessOutputChunk, Unsubscribe } from '@jini-ai/sandbox/core';

import { toSandboxError } from './errors.ts';

/** Exit code reported for a process that was terminated by a signal rather than exiting on its
 *  own. `CommandResult.exitCode` is a `number`, and Node reports `null` in that case; -1 is the
 *  conventional stand-in and is distinguishable from every real exit status. */
const SIGNALLED_EXIT_CODE = -1;

export interface SpawnConfig {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  /**
   * Accumulate stdout/stderr into the resolved `CommandResult`. On for `runCommand`/
   * `installDependencies`, which must return the full output. Off for `startProcess`: a dev
   * server runs for hours and buffering everything it prints is an unbounded memory leak, which
   * is why `ProcessHandle` offers `onOutput` and no transcript.
   */
  readonly collectOutput: boolean;
}

export interface SpawnedProcess {
  readonly pid: number | undefined;
  /** Resolves once the process has exited, with whatever output was collected. Rejects only if
   *  the process could not be spawned at all. */
  readonly exited: Promise<CommandResult>;
  /** True once the process has exited, however it exited. */
  hasExited(): boolean;
  onOutput(listener: (chunk: ProcessOutputChunk) => void): Unsubscribe;
  /** Terminate the process group and resolve once it has actually gone. Safe to call on an
   *  already-exited process, and safe to call twice. */
  stop(graceMs: number): Promise<void>;
}

/** Signal a whole process group, falling back to the direct child if the group signal is
 *  unavailable (Windows) or the group is already gone. Both throws are expected states, not
 *  errors: a process that exited between the liveness check and the signal is exactly the
 *  outcome the caller wanted. */
function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
    return;
  } catch {
    /* No such group — fall through to the direct child. */
  }
  try {
    process.kill(pid, signal);
  } catch {
    /* Already gone. */
  }
}

/** Wires one stream's `data` events into the shared listener set, and optionally into a
 *  transcript. */
function pipeStream(
  stream: NodeJS.ReadableStream | null,
  which: 'stdout' | 'stderr',
  listeners: Set<(chunk: ProcessOutputChunk) => void>,
  transcript: string[] | undefined,
): void {
  if (stream === null) return;
  stream.setEncoding('utf8');
  stream.on('data', (text: string) => {
    if (transcript !== undefined) transcript.push(text);
    for (const listener of listeners) listener({ stream: which, text });
  });
}

/**
 * Spawn `command` with `args` as a detached process group under `config.cwd`.
 *
 * No shell. This is the one place the local driver is structurally safer than the E2B adapter
 * rather than merely different: E2B's API takes a single command *string*, so `wrap-e2b-sandbox`
 * has to build one and `shell-quote.ts` exists to keep LLM-authored arguments from being
 * reinterpreted by a shell. `child_process.spawn` takes an argv array, so no shell parses these
 * arguments and there is nothing to quote or to get wrong.
 */
export function spawnInProject(
  command: string,
  args: readonly string[],
  config: SpawnConfig,
): SpawnedProcess {
  const listeners = new Set<(chunk: ProcessOutputChunk) => void>();
  const stdout: string[] | undefined = config.collectOutput ? [] : undefined;
  const stderr: string[] | undefined = config.collectOutput ? [] : undefined;

  let child: ChildProcess;
  try {
    child = spawn(command, [...args], {
      cwd: config.cwd,
      env: config.env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    // Synchronous throws from `spawn` are rare (an invalid option shape rather than a missing
    // binary), but a caller must still get a `SandboxOperationError` rather than a raw one.
    throw toSandboxError(error, `Failed to start: ${command}`, 'unavailable');
  }

  pipeStream(child.stdout, 'stdout', listeners, stdout);
  pipeStream(child.stderr, 'stderr', listeners, stderr);

  let exitedFlag = false;
  const exited = new Promise<CommandResult>((resolve, reject) => {
    let settled = false;
    child.on('error', (error) => {
      exitedFlag = true;
      if (settled) return;
      settled = true;
      // ENOENT here means the program is not on PATH, which core's `'unavailable'` category
      // explicitly covers ("a required local runtime/binary missing") — not `'not-found'`, which
      // is about a requested file path.
      reject(toSandboxError(error, `Failed to start: ${command}`, 'unavailable'));
    });
    child.on('close', (code) => {
      exitedFlag = true;
      if (settled) return;
      settled = true;
      resolve({
        stdout: stdout?.join('') ?? '',
        stderr: stderr?.join('') ?? '',
        exitCode: code ?? SIGNALLED_EXIT_CODE,
      });
    });
  });

  /** Never rejects, so `stop` can await termination without inheriting a spawn failure. */
  const settled = exited.then(
    () => undefined,
    () => undefined,
  );

  return {
    pid: child.pid,
    exited,
    hasExited: () => exitedFlag,
    onOutput(listener): Unsubscribe {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async stop(graceMs: number): Promise<void> {
      if (exitedFlag || child.pid === undefined) return;
      signalGroup(child.pid, 'SIGTERM');

      let timer: NodeJS.Timeout | undefined;
      const graceExpired = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), graceMs);
      });
      const stoppedInTime = await Promise.race([settled.then(() => true as const), graceExpired]);
      if (timer !== undefined) clearTimeout(timer);

      if (!stoppedInTime) {
        signalGroup(child.pid, 'SIGKILL');
        await settled;
      }
    },
  };
}
