/**
 * A tiny, disposable child process for exercising real OS process-identity behaviour without
 * paying the cost of booting a full `apps/server` daemon in every test. `project-identity.ts` and
 * `project-process.ts`'s termination logic only ever inspect a pid's OWN command line and liveness
 * (`ps`, `process.kill(pid, 0)`) — they do not care what the process actually does — so a plain
 * Node script carrying the same identity argv a real project daemon would carry is a faithful, fast
 * stand-in for the tests in this directory that are about the supervision mechanics rather than
 * about `apps/server` itself.
 *
 * **Deliberately a script FILE, not `node -e`.** The first version of this helper used `-e`, and
 * every test built on it failed: `node -e "<script>" --jenzi-project-id=x` exits immediately with
 * code 9 — Node's eval mode tries to parse a trailing `--foo=bar` token as one of ITS OWN CLI
 * flags rather than a script argument, and fails closed. Running a real `.js` file has none of that
 * ambiguity (`node file.js --foo=bar` always forwards `--foo=bar` to the script), which is also
 * exactly how `project-process.ts` invokes the real daemon in production — so this helper now
 * matches production's own spawn shape instead of diverging from it for convenience.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** One scratch directory for every dummy-process script this test run writes, created lazily so
 *  test files that never spawn a dummy process never touch the filesystem for this. */
let scriptDir: string | undefined;
function resolveScriptDir(): string {
  scriptDir ??= mkdtempSync(path.join(os.tmpdir(), 'jenzi-dummy-process-'));
  return scriptDir;
}

export interface DummyProcessOptions {
  /** When true, the process installs a `SIGTERM` handler that does nothing — simulating a process
   *  that survives the graceful-stop window and forces the SIGKILL escalation path. */
  readonly ignoreSigterm?: boolean;
  /** When set, the process binds a TCP listener on this port so port-based reconcile checks
   *  (`isPortFree`, `findPortListenerPid`) see it as genuinely held. */
  readonly listenPort?: number;
  /** Extra argv appended after the script — where `buildIdentityArgs`' tokens go, or a
   *  deliberately WRONG set of them, depending on what the test needs to prove. */
  readonly extraArgs?: readonly string[];
}

/**
 * Spawns a long-lived Node process with the given behaviour and argv.
 *
 * The script prints `ready` to stdout only once its requested setup (installing the `SIGTERM`
 * no-op handler, binding the listener) has actually completed — never a fixed sleep on the
 * caller's side. A short, fixed delay was tried first and was flaky under load (this harness runs
 * several agents' processes concurrently): a spawned Node process's time-to-first-statement is not
 * bounded tightly enough for a magic-number sleep to be a reliable synchronization primitive.
 * {@link waitUntilReady} is the correct wait; use it before asserting anything about this process.
 *
 * @returns The live `ChildProcess`. Callers must clean up with {@link killDummyProcess}.
 */
export function spawnDummyProcess(options: DummyProcessOptions = {}): ChildProcess {
  const script = [
    options.ignoreSigterm ? "process.on('SIGTERM', () => {});" : '',
    options.listenPort !== undefined
      ? `require('node:net').createServer().listen(${options.listenPort}, '127.0.0.1', () => console.log('ready'));`
      : "console.log('ready');",
    'setInterval(() => {}, 1000);',
  ]
    .filter((line) => line.length > 0)
    .join('\n');
  const scriptFile = path.join(resolveScriptDir(), `${Date.now()}-${Math.random().toString(36).slice(2)}.cjs`);
  writeFileSync(scriptFile, script, 'utf8');
  return spawn(process.execPath, [scriptFile, ...(options.extraArgs ?? [])], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

/**
 * Waits for a process spawned by {@link spawnDummyProcess} to report it has finished its setup.
 * @throws If `ready` is not seen on stdout within `timeoutMs`.
 */
export function waitUntilReady(child: ChildProcess, timeoutMs = 5_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dummy process did not report ready in time')), timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString('utf8').includes('ready')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** Waits for `child` to report it has exited (or is already gone), with a hard ceiling so a test
 *  bug cannot hang the suite forever. */
export function waitForExit(child: ChildProcess, timeoutMs = 5_000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Unconditional cleanup for a dummy process a test is done with — SIGKILL, then wait for exit.
 *  Safe to call on an already-exited process. */
export async function killDummyProcess(child: ChildProcess): Promise<void> {
  if (child.pid === undefined) return;
  try {
    process.kill(child.pid, 'SIGKILL');
  } catch {
    /* Already gone. */
  }
  await waitForExit(child);
}
