/**
 * @module daemon-discovery
 *
 * Finding a running Jenzi daemon — and deciding whether to believe what is found.
 *
 * The daemon publishes `<dataDir>/daemon.json` (`url`/`host`/`port`/`pid`/`startedAt`) once it is
 * listening and removes it on a graceful `stop()`, guarded so a late-shutting old daemon cannot
 * delete a newer one's record (`@jini-ai/server`'s `create-local-node-daemon.ts:453,388`, backed by
 * `@jini-ai/sidecar`'s `daemon-registry.ts`). `12-server-reuse-plan.md` §6 Stage 1 calls that record
 * "the desktop hook", and it is — but it is **half** of one, and shipping only the half is how a
 * shell ends up rendering a white page against a dead port.
 *
 * `@jini-ai/sidecar`'s `readLiveDaemonRegistryRecord` already refuses a record whose `pid` is no
 * longer alive (`daemon-registry.ts:128-133`), which covers the ordinary crash. Three cases survive
 * that check, and every one of them yields a record this shell would otherwise connect to:
 *
 * 1. **PID reuse.** `isProcessAlive` is `process.kill(pid, 0)` (`daemon-registry.ts:84-93`) — it
 *    asks whether *a* process holds that number, never whether it is the daemon that wrote the
 *    record. After a crash the OS is free to hand 13623 to anything, and on macOS/Linux it will.
 * 2. **A live but wedged daemon.** The process exists, the record is accurate, and nothing answers.
 * 3. **Someone else on the port.** A record can be stale in the other direction: the daemon is gone,
 *    its port was reused by an unrelated dev server, and a shell that trusts `record.url` points a
 *    window at it.
 *
 * So discovery here is two-stage: the file (with sidecar's liveness check) narrows the candidate,
 * an HTTP probe confirms it. `GET /api/health` is the right probe because it stays reachable with no
 * bearer token by construction — it is in http-kit's `OPEN_PROBE_PATHS` and the `health` feature
 * mounts it in the `probe` phase, ahead of every security middleware (both recorded, with
 * `file:line`, in `apps/server/src/security.ts:38-45`).
 *
 * Deliberately Electron-free. Nothing in this file knows a window exists, which is what lets
 * `daemon-supervisor.ts` reuse `discoverLiveDaemon` as its readiness probe — one definition of "the
 * daemon is up", used by both the attach path and the spawn path, so they cannot drift into
 * disagreeing about it.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { readLiveDaemonRegistryRecord, resolveDaemonRegistryPath } from '@jini-ai/sidecar';
import type { LocalDaemonRegistryRecord } from '@jini-ai/sidecar';

import { resolveDefaultServerDataDir } from './data-directories.js';

/**
 * Where the daemon's bearer token lives, mirroring `apps/server/src/security.ts`'s
 * `resolveTokenFile` — `JENZI_API_TOKEN_FILE`, else `~/.jenzi/api-token`.
 *
 * Deliberately NOT under `dataDir`. Agent runs execute at `<dataDir>/workspace` with permissions
 * bypassed, so a token beside it is one `../` from model-authored code; the server refuses to boot
 * with the token there. This shell has to resolve it the same way or it reads a file that is no
 * longer written.
 */
const TOKEN_FILE_ENV_VAR = 'JENZI_API_TOKEN_FILE';
const DEFAULT_TOKEN_DIR = '.jenzi';
const TOKEN_FILE_NAME = 'api-token';

/** Unauthenticated liveness route. See this module's doc for why it needs no token. */
const HEALTH_PATH = '/api/health';

/**
 * How long one health probe gets. Short on purpose: this runs between the user launching the app
 * and anything appearing on screen, and its failure case is not fatal — it means "spawn one
 * instead", which is a second or two of work, not an error.
 */
const DEFAULT_PROBE_TIMEOUT_MS = 1_500;

/** A daemon this shell has confirmed is actually answering, not merely recorded as existing. */
export interface LiveDaemon {
  /** The daemon's base URL, from its own discovery record — never assembled from a guessed port. */
  readonly url: string;
  /** The full record, so a caller can report the pid it attached to. */
  readonly record: LocalDaemonRegistryRecord;
}

/**
 * Resolves the daemon's data directory — the one input both sides of discovery must agree on.
 *
 * Mirrors `apps/server/src/main.ts` (`JENZI_DATA_DIR`, else `<cwd>/.jenzi-data`) with one
 * substitution that is the entire point: the server resolves its default against `process.cwd()`,
 * and a desktop shell's cwd is wherever the OS launched the bundle from — `/` on macOS for a
 * double-clicked app. `12-server-reuse-plan.md` §8 point 2 names this trap by name. The caller
 * passes an explicit `repoRoot` derived from `import.meta.url`, so the two processes land on the
 * same directory regardless of who started whom.
 *
 * @param input - `repoRoot`, the Jenzi checkout root; `env` defaults to `process.env`.
 * @returns The absolute data directory path.
 */
export function resolveDataDir(input: {
  readonly repoRoot: string;
  readonly env?: NodeJS.ProcessEnv;
}): string {
  const env = input.env ?? process.env;
  const configured = (env.JENZI_DATA_DIR ?? '').trim();
  if (configured.length > 0) return path.resolve(configured);
  // `apps/server` is where the server's own `process.cwd()` points under `pnpm --filter @jenzi/server
  // dev`, so this is the same directory that flow already writes — not a second, parallel one.
  return resolveDefaultServerDataDir(input.repoRoot);
}

/**
 * Reads the daemon's bearer token, when one exists.
 *
 * The daemon does gate `/api` now (`main.ts` calls `provisionApiToken`), so this is load-bearing
 * rather than opportunistic: without it every non-probe request from this shell is a 401.
 *
 * Takes no `dataDir` on purpose. The token deliberately does not live there — see
 * {@link TOKEN_FILE_ENV_VAR} — and accepting a directory the file is guaranteed not to be in would
 * be an invitation to `path.join` it back.
 *
 * Never throws. A missing, unreadable, or empty file all mean "no token", which is the accurate
 * answer for a daemon that has not written one yet.
 *
 * @param options - `env` defaults to `process.env`; `home` defaults to `os.homedir()`.
 * @returns The trimmed token, or `null`.
 */
export function readApiToken(
  options: { readonly env?: NodeJS.ProcessEnv; readonly home?: string } = {},
): string | null {
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const override = (env[TOKEN_FILE_ENV_VAR] ?? '').trim();
  const file = path.resolve(override || path.join(home, DEFAULT_TOKEN_DIR, TOKEN_FILE_NAME));
  let token: string;
  try {
    token = readFileSync(file, 'utf8').trim();
  } catch (error) {
    if (override || (error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
    // A daemon started before migration may still be using the old token file.
    try {
      token = readFileSync(path.join(home, '.zana', TOKEN_FILE_NAME), 'utf8').trim();
    } catch {
      return null;
    }
  }
  return token || null;
}

/**
 * Asks a candidate daemon whether it is actually there.
 *
 * `AbortSignal.timeout` rather than an unbounded `fetch`: the case this exists to catch is a wedged
 * process that accepts the connection and never answers, and an unbounded probe would hang the
 * launch on precisely the failure it was added to detect.
 *
 * @param input - `url`, the candidate base URL; `token`, sent as a bearer when non-null.
 * @param options - `timeoutMs` defaults to {@link DEFAULT_PROBE_TIMEOUT_MS}.
 * @returns `true` only on a 2xx. Every other outcome — non-2xx, connection refused, DNS failure,
 *  timeout — is `false`, because the caller's next move is identical for all of them.
 */
export async function probeDaemonHealth(
  input: { readonly url: string; readonly token?: string | null },
  options: { readonly timeoutMs?: number } = {},
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  try {
    const response = await fetch(new URL(HEALTH_PATH, input.url), {
      signal: AbortSignal.timeout(timeoutMs),
      headers: input.token == null ? {} : { authorization: `Bearer ${input.token}` },
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * The full discovery probe: record, liveness, then a real request.
 *
 * Returns `null` for every kind of "no daemon here" — no record, a stale one, a dead pid, a live pid
 * that does not answer. That flattening is deliberate: the caller ({@link
 * import('./daemon-supervisor.js')}) does the same thing in all four cases, and distinguishing them
 * would only invite a call site to handle three of them and forget the fourth.
 *
 * @param input - `dataDir`, the daemon's data directory; `token` overrides the on-disk lookup.
 * @param options - `timeoutMs` for the health probe.
 * @returns The confirmed daemon, or `null`.
 */
export async function discoverLiveDaemon(
  input: { readonly dataDir: string; readonly token?: string | null },
  options: { readonly timeoutMs?: number } = {},
): Promise<LiveDaemon | null> {
  const record = await readLiveDaemonRegistryRecord(resolveDaemonRegistryPath(input.dataDir));
  if (record === null) return null;
  const token = input.token === undefined ? readApiToken() : input.token;
  if (!(await probeDaemonHealth({ url: record.url, token }, options))) return null;
  return { url: record.url, record };
}
