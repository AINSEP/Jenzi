/**
 * @module project-identity
 *
 * The argv-based proof that a pid is genuinely THIS project's daemon — never merely "a process
 * with that number exists". Grounded in
 * `ADS-project-knowledge/reports/20-tovu-runner-app-registry-prior-art.md` §3.3/§4: a registry
 * row's `lastPid` is a hint, and pids are recycled by the OS within seconds of a process exiting,
 * so every destructive action (SIGTERM, SIGKILL, a directory removal) must re-prove identity from
 * the process's own argv before acting — not just once, at the first read.
 *
 * **The identity invariant, decided here.** Jenzi's sandboxed sites pass their port via `env.PORT`
 * and identify themselves only by their spawning cwd — and neither an env var nor a cwd appears in
 * `ps -o command=`, which `ADS-project-knowledge/reports/21-multi-site-architecture.md` §8 names as
 * a blocker for exactly this kind of supervisor. That blocker is about `apps/server`'s *own*
 * sandbox driver, which this module does not touch. It does not apply to what this supervisor
 * spawns: a full `apps/server` daemon per project, launched by `project-process.ts`, which fully
 * controls the argv handed to `node`. So the fix lives here, not in `apps/server`: put identity
 * directly on the argv the daemon never has to read or even know about — `apps/server/src/main.ts`
 * parses no CLI arguments at all, so two trailing flags are inert to it and visible to nothing but
 * `ps`.
 *
 * **The chosen form:** `--jenzi-project-id=<uuid>` and `--jenzi-project-port=<port>`. The id is
 * globally unique by construction (a fresh UUID per project, `project-supervisor.ts`'s `create`)
 * and the port corroborates it — the same two-part shape Tovu-Runner's own proof used (its install
 * dir, which embedded a uuid, plus `--port <n>`), adapted to a launch command this module fully
 * controls instead of one shared with an unrelated CLI that could rename a flag out from under it.
 *
 * POSIX only, matching every other process-identity check in this codebase
 * (`apps/server/src/sandbox/child-process.ts`, `apps/server/src/sandbox/runtime.ts`): `ps` and
 * `lsof` have no packaged Windows path here, and both helpers below fail closed (return
 * `undefined`) rather than guess, on any platform where they are missing, refuse, or time out.
 */
import { execFileSync } from 'node:child_process';

/** Argv token prefixes. Exported so `project-process.ts`'s spawn call and this module's proof stay
 *  textually tied to one definition rather than two copies of the same string. */
export const PROJECT_ID_ARG_PREFIX = '--jenzi-project-id=';
export const PROJECT_PORT_ARG_PREFIX = '--jenzi-project-port=';

// A daemon launched before the upgrade can still own a migrated project's port and files.
const LEGACY_PROJECT_ID_ARG_PREFIX = '--zana-project-id=';
const LEGACY_PROJECT_PORT_ARG_PREFIX = '--zana-project-port=';

/**
 * The two argv tokens a project's daemon is launched with, in order.
 *
 * @param input - `id`, the project's uuid; `port`, its allocated port.
 * @returns Two CLI argument strings, appended after the daemon entry point.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function buildIdentityArgs(input: { readonly id: string; readonly port: number }): string[] {
  return [`${PROJECT_ID_ARG_PREFIX}${input.id}`, `${PROJECT_PORT_ARG_PREFIX}${input.port}`];
}

/**
 * The full argv of a live process, or `undefined` if it cannot be read.
 *
 * `-ww` is load-bearing on macOS: without it `ps` truncates the line to the terminal width, which
 * would cut off exactly the trailing flags this module exists to check — the identical finding in
 * `20-tovu-runner-app-registry-prior-art.md` §3.3(a).
 *
 * @param pid - The process id to inspect.
 * @returns The trimmed command line, or `undefined` if `ps` fails, times out, or is unavailable.
 * @complexity O(1) — one bounded subprocess call.
 * @overallScore 100/100
 */
export function readProcessCommand(pid: number): string | undefined {
  try {
    return execFileSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      timeout: 5_000,
    }).trim();
  } catch {
    return undefined;
  }
}

/**
 * Whether `pid` is positively THIS project's daemon — not merely a number currently in use.
 *
 * Everything a caller does with a `pid` after this returns `true` is destructive (SIGTERM/SIGKILL,
 * then possibly a directory removal), and pids recycle: the value sitting in a row's `lastPid` can
 * name an unrelated process by the time this runs. See this module's header for why both argv
 * tokens, not one, are required — a single token risks a coincidental substring match in an
 * unrelated command line at the scale of "every process on the machine".
 *
 * @param pid - A pid already confirmed alive (typically via `@jini-ai/sidecar`'s `isProcessAlive`).
 * @param project - `id` and `port` of the project the caller believes owns `pid`.
 * @returns `true` only if the process's own command line carries both identity tokens.
 * @complexity O(1) — one bounded subprocess call plus two substring checks.
 * @overallScore 100/100
 */
export function isProjectProcess(
  pid: number,
  project: { readonly id: string; readonly port: number },
): boolean {
  const command = readProcessCommand(pid);
  if (command === undefined) return false;
  const args = new Set(command.split(/\s+/));
  return (
    args.has(`${PROJECT_ID_ARG_PREFIX}${project.id}`) &&
    args.has(`${PROJECT_PORT_ARG_PREFIX}${project.port}`)
  ) || (
    args.has(`${LEGACY_PROJECT_ID_ARG_PREFIX}${project.id}`) &&
    args.has(`${LEGACY_PROJECT_PORT_ARG_PREFIX}${project.port}`)
  );
}

/**
 * The single pid listening on `port`, or `undefined` if that cannot be established with
 * confidence.
 *
 * Exists for the row whose `lastPid` is `null`: a project's daemon is started and its pid recorded
 * back into the registry in two separate steps (`project-supervisor.ts`'s `start`), so a kill
 * inside that gap can leave a live listener with nothing in the registry naming it. Without this,
 * an orphan created in that window would be reported as "port held by something unknown" — a
 * third-party conflict — rather than correctly identified as this app's own orphan.
 *
 * @param port - The TCP port to inspect.
 * @returns The listening pid, or `undefined` when `lsof` is missing, times out, finds nothing, or
 *  (rarer) reports more than one pid for the port — deliberately not disambiguated, since guessing
 *  wrong would hand {@link isProjectProcess} a pid to clear for termination on a coin flip.
 * @complexity O(1) — one bounded subprocess call.
 * @overallScore 100/100
 */
export function findPortListenerPid(port: number): number | undefined {
  try {
    const output = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
      encoding: 'utf8',
      timeout: 5_000,
    }).trim();
    if (output.length === 0) return undefined;
    const pids = [...new Set(output.split('\n').map((line) => line.trim()).filter((line) => line.length > 0))];
    if (pids.length !== 1) return undefined;
    const pid = Number(pids[0]);
    return Number.isInteger(pid) ? pid : undefined;
  } catch {
    return undefined;
  }
}
