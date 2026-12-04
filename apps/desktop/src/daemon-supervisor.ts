/**
 * @module daemon-supervisor
 *
 * Who owns the daemon's lifecycle: attach to one that is already running, or start one.
 *
 * **Attach wins, always.** The precedence is not a tuning knob — it is the requirement that the
 * website and the desktop app be testable at the same time, expressed as code. If the shell spawned
 * unconditionally, launching the desktop app while `pnpm --filter @jenzi/server dev` was running
 * would produce a second daemon on the same `dataDir`, which means two processes opening the same
 * sqlite files and two writers racing for one `daemon.json` record. Attaching instead makes the
 * desktop app a second *client* of the running daemon, exactly as the browser is.
 *
 * The corollary is the rule this module actually enforces: **the shell only stops what the shell
 * started.** {@link DaemonAttachment.owned} carries that fact to the quit handler. A shell that
 * killed an attached daemon on close would terminate the daemon serving someone's browser session,
 * which is the same bug in the other direction.
 *
 * On the spawn side this deliberately uses `@jini-ai/desktop-host`'s `SidecarLauncherPort` rather
 * than reaching for `node:child_process`: it already does log capture to a file, readiness polling
 * that *races the child's own exit* so a daemon that dies at startup fails fast instead of hanging
 * out the full timeout, and graceful shutdown with a signal-kill fallback (`sidecar.ts:79-133`).
 * That is the launch/readiness/shutdown triple, already written and already tested.
 *
 * What it deliberately does **not** do is respawn. `12-server-reuse-plan.md` §2b item 1 records the
 * gap accurately: `desktop-host`'s launcher has no respawn ladder, no backoff, no crash-loop cap.
 * A skeleton that invented half of one would be worse than a skeleton that reports the crash and
 * stops — see this module's `onExit` handler.
 */
import path from 'node:path';

import type { SidecarHandle, SidecarLauncherPort } from '@jini-ai/desktop-host';

import { discoverLiveDaemon, probeDaemonHealth, readApiToken } from './daemon-discovery.js';
import { resolveDefaultServerDataDir, resolveExistingServerDataDir } from './data-directories.js';
import type { LiveDaemon } from './daemon-discovery.js';

/**
 * How long a freshly spawned daemon gets to publish a live, answering discovery record. Generous
 * relative to the daemon's actual boot (sub-second locally) because the cost of being wrong is a
 * spurious launch failure, and `waitUntilReady` returns the moment the probe succeeds rather than
 * waiting out the budget.
 */
const READY_TIMEOUT_MS = 20_000;

/** Between readiness probes. Each probe is a file read plus one loopback request. */
const READY_POLL_INTERVAL_MS = 200;

export interface DaemonAttachment {
  readonly url: string;
  /**
   * Whether this shell started the process. The single input to the quit decision — see this
   * module's doc for why an attached daemon must outlive the window that was watching it.
   */
  readonly owned: boolean;
  /** The pid, for the boot log. Reporting which process was joined is most of the diagnosis when a shell attaches to the wrong one. */
  readonly pid: number | undefined;
  /** Graceful stop for an owned daemon; a no-op for an attached one. Idempotent. */
  stop(): Promise<void>;
}

export interface AttachOrStartDeps {
  readonly dataDir: string;
  /** Jenzi checkout root, resolved from `import.meta.url` — never `process.cwd()`. */
  readonly repoRoot: string;
  /** `createNodeSidecarLauncher()` in production; a fake in tests. */
  readonly launcher: SidecarLauncherPort;
  /** `JINI_ALLOWED_ORIGINS` for a daemon this shell spawns. See `vibecoding-target.ts`. */
  readonly allowedOrigins: string;
  /** Where the spawned daemon's stdout/stderr is captured. */
  readonly logPath: string;
  readonly env?: NodeJS.ProcessEnv;
  /** Reports a crash of an owned daemon. Separate from the return value because it can fire at any point after a successful start. */
  readonly onUnexpectedExit?: (detail: { code: number | null; signal: NodeJS.Signals | null }) => void;
}

/**
 * The interpreter the daemon runs under.
 *
 * `node` from `PATH` by default, and specifically **not** `process.execPath`: inside Electron's main
 * process that is the Electron binary, and spawning it would boot a second copy of this app rather
 * than the server. Defaulting to `PATH` also ties the desktop flow to the same interpreter
 * `pnpm --filter @jenzi/server dev` already uses, so a machine where the web flow works is a machine
 * where this works — including the Node version needed for `apps/server`'s untranspiled
 * `src/main.ts`, which `@jenzi/server`'s own `dev` script runs with no flags and therefore requires
 * a Node with type-stripping on by default.
 *
 * `JENZI_NODE_BIN` is the escape hatch, and the packaging answer: a bundled app ships its own Node
 * (or re-executes `process.execPath` with `ELECTRON_RUN_AS_NODE=1`) and points this at it.
 */
function resolveNodeBin(env: NodeJS.ProcessEnv): string {
  const configured = (env.JENZI_NODE_BIN ?? '').trim();
  return configured.length > 0 ? configured : 'node';
}

/** The daemon entry point, resolved from the checkout root rather than assumed relative to cwd. */
function resolveServerEntry(repoRoot: string): string {
  return path.join(repoRoot, 'apps', 'server', 'src', 'main.ts');
}

/**
 * Attaches to a live daemon, or starts one and waits for it to become live.
 *
 * Precedence, highest first:
 * 1. **`JENZI_DAEMON_URL`** — attach to exactly that, and never spawn. An operator naming a daemon
 *    has said which one they mean; falling back to spawning a different one would silently ignore
 *    them. Unreachable is therefore an error here, where everywhere else it means "spawn instead".
 * 2. **A live discovery record** — attach. This is the case that makes web and desktop run in
 *    parallel, and it is the common one during development.
 * 3. **Spawn.** Nothing is running, so this shell owns one.
 *
 * @param deps - See {@link AttachOrStartDeps}.
 * @returns The attachment, with `owned` recording which branch was taken.
 * @throws If `JENZI_DAEMON_URL` names a daemon that does not answer, or if a spawned daemon fails to
 *  become ready within {@link READY_TIMEOUT_MS} (the sidecar launcher's own error names the log
 *  file, which is where the reason will be).
 */
export async function attachOrStartDaemon(deps: AttachOrStartDeps): Promise<DaemonAttachment> {
  const env = deps.env ?? process.env;

  const explicit = (env.JENZI_DAEMON_URL ?? '').trim();
  if (explicit.length > 0) {
    const token = readApiToken();
    if (!(await probeDaemonHealth({ url: explicit, token }))) {
      throw new Error(`JENZI_DAEMON_URL is set to ${explicit} but nothing there answered GET /api/health`);
    }
    return { url: explicit, owned: false, pid: undefined, stop: async () => {} };
  }

  const defaultDataDir = resolveDefaultServerDataDir(deps.repoRoot);
  const usesDefaultDataDir = !(env.JENZI_DATA_DIR ?? '').trim() && deps.dataDir === defaultDataDir;
  const discoveryDir = usesDefaultDataDir ? resolveExistingServerDataDir(deps.repoRoot) : deps.dataDir;
  const existing = await discoverLiveDaemon({ dataDir: discoveryDir });
  if (existing !== null) {
    return { url: existing.url, owned: false, pid: existing.record.pid, stop: async () => {} };
  }

  return await startDaemon(deps, env, usesDefaultDataDir);
}

/**
 * @internal Spawns the daemon and blocks until discovery confirms it, not merely until it spawned.
 *
 * The readiness probe is {@link discoverLiveDaemon} — the same function the attach path uses. One
 * definition of "the daemon is up", shared by both branches, so they cannot drift into disagreeing
 * about what "up" means. It also means readiness implies the discovery record exists, which is what
 * a *later* shell (or the CLI) will read.
 */
async function startDaemon(
  deps: AttachOrStartDeps, env: NodeJS.ProcessEnv, usesDefaultDataDir: boolean,
): Promise<DaemonAttachment> {
  const handle: SidecarHandle = await deps.launcher.launch({
    command: resolveNodeBin(env),
    args: [resolveServerEntry(deps.repoRoot)],
    // `cwd` is stated rather than inherited: the server's own `dataDir` default resolves against
    // `process.cwd()`, and the shell's cwd is wherever the OS
    // launched it from. Leave the default unset so the server can migrate its previous directory.
    cwd: path.join(deps.repoRoot, 'apps', 'server'),
    env: {
      ...env,
      JENZI_DATA_DIR: usesDefaultDataDir ? undefined : deps.dataDir,
      // Set here, into a child this process owns — never by editing the server's own list.
      JINI_ALLOWED_ORIGINS: deps.allowedOrigins,
    },
    logPath: deps.logPath,
  });

  let stopped = false;
  handle.process.onExit((code, signal) => {
    if (stopped) return;
    // Reported, not respawned. See this module's doc: `SidecarLauncherPort` has no crash-loop cap,
    // and a naive restart loop against a daemon that fails deterministically at boot is a fork bomb
    // with extra steps.
    deps.onUnexpectedExit?.({ code, signal });
  });

  try {
    await handle.waitUntilReady({
      probe: () => discoverLiveDaemon({ dataDir: deps.dataDir }),
      isReady: (daemon): boolean => daemon !== null,
      timeoutMs: READY_TIMEOUT_MS,
      pollIntervalMs: READY_POLL_INTERVAL_MS,
    });
  } catch (error) {
    stopped = true;
    await handle.shutdown().catch(() => undefined);
    throw error;
  }

  const live = await discoverLiveDaemon({ dataDir: deps.dataDir });
  if (live === null) {
    // Ready a moment ago and gone now: a crash in the gap. Surfaced rather than papered over with a
    // retry, because the log file the launcher captured is the useful artifact here.
    stopped = true;
    await handle.shutdown().catch(() => undefined);
    throw new Error(`daemon became ready then disappeared; see ${deps.logPath}`);
  }

  return {
    url: live.url,
    owned: true,
    pid: handle.process.pid,
    async stop(): Promise<void> {
      if (stopped) return;
      stopped = true;
      // `SidecarHandle.shutdown()` only *waits* unless given a `requestShutdown`
      // (`desktop-host/src/sidecar.ts:121-133`), so a SIGTERM has to be asked for. The server
      // installs a SIGTERM handler that calls `daemon.stop()` (`apps/server/src/main.ts:170`), which
      // is what removes the discovery record — so this is the path that leaves no stale
      // `daemon.json` behind, and the SIGKILL fallback is only reached if that hangs.
      await handle.shutdown({ requestShutdown: async () => void handle.process.kill('SIGTERM') });
    },
  };
}

export type { LiveDaemon };
