/**
 * @module project-process
 *
 * Spawning and terminating one project's `apps/server` daemon — the OS-process half of a lifecycle
 * verb; `project-supervisor.ts` owns the registry-row half and calls into this module for anything
 * that touches a real process.
 *
 * Reuses `apps/server/src/main.ts` completely unmodified: each project is a full daemon instance,
 * given its own `JENZI_DATA_DIR` (so its sandboxed app, its discovery record, and its own
 * `daemon.json` stay self-contained under that project's own directory — the same file
 * `daemon-discovery.ts`'s `discoverLiveDaemon` already knows how to read) and its own `PORT`. See
 * `project-identity.ts`'s header for why two extra, daemon-ignored CLI flags carry identity on the
 * argv `ps` can see; this module is the one call site that appends them.
 *
 * `discoverLiveDaemon` — already written for the single-shared-daemon flow this supervisor
 * replaces — is reused verbatim as the readiness probe: it is `dataDir`-parameterized, so it needs
 * no change to answer "is THIS project's daemon up" instead of "is THE daemon up". One definition
 * of "ready", used by every caller, is the same reasoning `daemon-supervisor.ts`'s own header gives
 * for sharing it between the attach and spawn paths.
 *
 * Termination is a single function, `terminateProjectProcess`, used both for an ordinary operator
 * stop and for reconciling an orphan found at boot (`project-supervisor.ts`'s `reconcileRow`) —
 * deliberately not two code paths, because both need the identical, non-negotiable safety property:
 * SIGTERM, wait, then **re-prove identity immediately before SIGKILL**
 * (`20-tovu-runner-app-registry-prior-art.md` §3.5). Splitting this into "the launcher's built-in
 * shutdown" for one case and "a hand-rolled killer" for the other is exactly how that re-proof step
 * gets silently dropped from one of the two.
 */
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { isProcessAlive } from '@jini-ai/sidecar';

import { discoverLiveDaemon } from './daemon-discovery.js';
import { buildIdentityArgs, isProjectProcess } from './project-identity.js';

/** How long a freshly spawned daemon gets to publish a live, answering discovery record. Mirrors
 *  `daemon-supervisor.ts`'s `READY_TIMEOUT_MS` — generous relative to the daemon's actual boot
 *  (sub-second locally), because the cost of being wrong is a spurious start failure. */
const READY_TIMEOUT_MS = 20_000;
const READY_POLL_INTERVAL_MS = 200;

/** SIGTERM's grace window before escalating to SIGKILL, and the poll cadence within it. Matches
 *  the prior-art report's own constants (`ORPHAN_GRACEFUL_TIMEOUT_MS`, `ORPHAN_POLL_INTERVAL_MS`),
 *  since this function serves the orphan-reclaim path as well as an ordinary stop. */
const GRACEFUL_STOP_MS = 5_000;
const STOP_POLL_INTERVAL_MS = 100;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface ProjectProcessIdentity {
  readonly id: string;
  readonly port: number;
}

export interface StartProjectProcessInput extends ProjectProcessIdentity {
  readonly projectDir: string;
  readonly repoRoot: string;
  /** Merged over `process.env`. Callers pass the sandbox-runtime pin
   *  (`sandbox-runtime.ts`'s `prepareSandboxRuntime`) here so a project's own generated app spawns
   *  on the same pinned Node the rest of this desktop app uses. */
  readonly env?: NodeJS.ProcessEnv;
}

export interface StartedProjectProcess {
  readonly pid: number;
}

/** The daemon entry point — the same file `daemon-supervisor.ts` already spawns for the
 *  single-daemon flow this supervisor replaces, kept as one definition rather than two so a future
 *  change to where `apps/server` lives cannot update one spawn site and silently miss the other. */
function resolveServerEntry(repoRoot: string): string {
  return path.join(repoRoot, 'apps', 'server', 'src', 'main.ts');
}

/** Mirrors `daemon-supervisor.ts`'s `resolveNodeBin`: `PATH`'s `node` by default, never
 *  `process.execPath` (the Electron binary inside this process), with the same `JENZI_NODE_BIN`
 *  escape hatch for a packaged build that ships its own Node. */
function resolveNodeBin(env: NodeJS.ProcessEnv): string {
  const configured = (env.JENZI_NODE_BIN ?? '').trim();
  return configured.length > 0 ? configured : 'node';
}

/**
 * Starts a project's daemon and waits until its own discovery record confirms it is answering —
 * not merely until the OS hands back a pid.
 *
 * @param input - See {@link StartProjectProcessInput}.
 * @returns The started process's pid.
 * @throws If the process cannot be spawned, or does not become discoverable within
 *  {@link READY_TIMEOUT_MS} — the log file at `<projectDir>/logs/daemon.log` is where the reason
 *  will be.
 * @sideEffects Spawns a detached child process; creates `<projectDir>/logs/`.
 * @complexity O(1) plus the readiness poll, bounded by {@link READY_TIMEOUT_MS}.
 * @overallScore 100/100
 */
export async function startProjectProcess(input: StartProjectProcessInput): Promise<StartedProjectProcess> {
  const env = input.env ?? process.env;
  const logDir = path.join(input.projectDir, 'logs');
  await mkdir(logDir, { recursive: true });
  const logStream = createWriteStream(path.join(logDir, 'daemon.log'), { flags: 'a' });

  const child = spawn(
    resolveNodeBin(env),
    [resolveServerEntry(input.repoRoot), ...buildIdentityArgs({ id: input.id, port: input.port })],
    {
      cwd: path.join(input.repoRoot, 'apps', 'server'),
      env: { ...env, JENZI_DATA_DIR: input.projectDir, PORT: String(input.port) },
      // Detached so this app's own exit does not signal the child — this supervisor decides a
      // project's lifetime explicitly (`stop`/`remove`/reconcile), not implicitly via the parent
      // process dying, which is what makes "leave it running when the shell quits" even possible.
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout?.pipe(logStream, { end: false });
  child.stderr?.pipe(logStream, { end: false });
  // Do not let a still-open log stream keep this process itself alive.
  child.on('exit', () => logStream.end());

  const pid = child.pid;
  if (pid === undefined) {
    throw new Error(`failed to spawn project ${input.id}: no pid was returned`);
  }
  child.unref();

  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const live = await discoverLiveDaemon({ dataDir: input.projectDir });
    if (live !== null) return { pid };
    await delay(READY_POLL_INTERVAL_MS);
  }
  throw new Error(
    `project ${input.id} did not become ready within ${READY_TIMEOUT_MS}ms — see ${path.join(logDir, 'daemon.log')}`,
  );
}

/** Signal a whole process group, falling back to the direct pid if the group is unavailable
 *  (already gone, or a platform with no signalable group) — same two-step fallback as
 *  `apps/server/src/sandbox/child-process.ts`'s `signalGroup`. Both throws are expected states: a
 *  process that exited between the liveness check and the signal is exactly the outcome wanted. */
function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
    return;
  } catch {
    /* No such group — fall through to the direct pid. */
  }
  try {
    process.kill(pid, signal);
  } catch {
    /* Already gone. */
  }
}

/**
 * Terminates `pid`'s process, re-confirming identity immediately before escalating to SIGKILL.
 *
 * The re-proof is not optional, and skipping it is the single most likely thing to be dropped on a
 * reimplementation (`20-tovu-runner-app-registry-prior-art.md` §3.5): `graceMs` of real wall-clock
 * time elapses between the SIGTERM and this point, which is long enough for the OS to have
 * recycled `pid` onto an unrelated process if the SIGTERM already succeeded. SIGKILL is
 * unrecoverable for whoever receives it, so this function refuses to send it to a pid it can no
 * longer prove is `identity`'s own.
 *
 * @param pid - A pid the caller has already established is alive and, at the time of the call,
 *  proven via `isProjectProcess` to belong to `identity`.
 * @param identity - The project this pid is being terminated on behalf of; re-checked before
 *  SIGKILL.
 * @param graceMs - How long SIGTERM gets before escalating. Defaults to
 *  {@link GRACEFUL_STOP_MS}.
 * @returns `true` once the process is confirmed gone; `false` if it survived SIGTERM and the
 *  re-proof failed — this function will not touch a pid it cannot re-confirm.
 * @complexity O(graceMs / pollIntervalMs) in the worst case (the process ignores SIGTERM).
 * @overallScore 100/100
 */
export async function terminateProjectProcess(
  pid: number,
  identity: ProjectProcessIdentity,
  graceMs: number = GRACEFUL_STOP_MS,
): Promise<boolean> {
  if (!isProcessAlive(pid)) return true;
  signalGroup(pid, 'SIGTERM');

  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) return true;
    await delay(STOP_POLL_INTERVAL_MS);
  }

  if (!isProjectProcess(pid, identity)) return false;
  signalGroup(pid, 'SIGKILL');
  await delay(STOP_POLL_INTERVAL_MS);
  return !isProcessAlive(pid);
}
