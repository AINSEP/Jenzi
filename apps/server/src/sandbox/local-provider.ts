/**
 * @file `SandboxProviderPort`, backed by a directory and child processes on this machine.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * THIS DRIVER IS NOT A SECURITY BOUNDARY. It runs model-authored code as the same OS user as the
 * server, with that user's filesystem, network and credentials. It is a development driver.
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 *
 * Concretely, and not as a disclaimer — this is the list a reviewer should check a hosted
 * deployment against before assuming any of it got fixed:
 *
 *  - **Same uid.** Generated code can read and write anything this user can: `~/.ssh`, the Jenzi
 *    checkout itself, the daemon's own SQLite event log under `.jenzi-data`.
 *  - **Same network namespace.** It can reach `127.0.0.1:5473` — the Jenzi daemon — plus the LAN
 *    and the internet. The daemon's origin guard is not an authentication boundary against a
 *    process running on the same host.
 *  - **No resource limits.** No CPU, memory, disk or process-count cap. A generated app can fill
 *    the disk or fork-bomb the machine.
 *  - **`npm install` runs arbitrary registry code.** Lifecycle scripts from any package the model
 *    chose to depend on execute here, before any of the generated app's own code does.
 *  - **Path containment is string-level.** `project-root.ts` blocks `..` and absolute paths; a
 *    symlink inside the project root pointing outside it is not blocked.
 *
 * The environment allowlist below narrows one of these (secrets in `process.env`) because it is
 * nearly free. It does not make the rest untrue, and no amount of hardening at this layer would:
 * isolation is a property of the *driver*, and the whole reason for adopting the port first is
 * that the driver is the replaceable part.
 *
 * Why adopt the port before the isolation exists:
 * `12-server-reuse-plan.md` §7.3's argument, which this file is the implementation of. What
 * cannot be retrofitted is the *port*, not the *driver* — a codebase that reached preview
 * processes directly has to be rewritten to gain isolation; a codebase that went through
 * `SandboxProviderPort` swaps this file for `@jini-ai/sandbox/e2b`'s Firecracker microVM adapter
 * with no caller changing. Verified: `createE2bSandboxProvider` (`sandbox/src/e2b/provider.ts:73`)
 * has the same `(config) => SandboxProviderPort` shape as `createLocalSandboxProvider` below, so
 * the swap is one construction site. The plan calls this "the decision that stays cheap"; the
 * design note records exactly which parts of that stay true and which do not.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { allocatePort } from '@jini-ai/sidecar';
import { SandboxOperationError } from '@jini-ai/sandbox/core';
import type { BootOptions, SandboxProviderPort } from '@jini-ai/sandbox/core';

import { createLocalSession } from './local-session.ts';
import type { LocalSandboxSession } from './local-session.ts';
import { resolveInsideRoot } from './project-root.ts';
import { resolveSandboxRuntime } from './runtime.ts';
import type { SandboxRuntime } from './runtime.ts';

/** Matches the E2B adapter's `DEFAULT_PREVIEW_CHECK_TIMEOUT_MS` (`e2b/provider.ts:24`). */
const DEFAULT_PREVIEW_CHECK_TIMEOUT_MS = 3_000;

/**
 * Environment variables forwarded to sandboxed processes.
 *
 * An allowlist, not `process.env`. The server's own environment holds the credentials Jenzi runs
 * on — model API keys above all — and handing them to model-authored code is a real exposure that
 * costs one constant to avoid. This is not isolation (see the file header); it is declining to
 * make the unisolated case worse than it has to be. `HOME` is what npm needs for its cache; the
 * rest keep tooling from misbehaving on locale or temp-directory assumptions.
 *
 * `PATH` is forwarded but is no longer where the sandbox's Node comes from — the session puts the
 * resolved runtime's `bin` directory in front of it (`runtime.ts`). It stays on the list because a
 * generated app's build still shells out to ordinary system tools, and because a server started
 * with no pinned runtime falls back to finding `node` on it.
 */
const FORWARDED_ENV_KEYS = ['PATH', 'HOME', 'SHELL', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR'];

export interface LocalSandboxProviderConfig {
  /** Directory that holds sandbox project roots, one subdirectory per app. Created on demand. */
  readonly rootDir: string;
  /**
   * Fixed project directory name under `rootDir`. Omit and every `boot()` gets a fresh one.
   * Supplying it is how a caller re-opens the same app's files across restarts — the smallest
   * useful part of the Stage 5b app registry, without pretending to be one.
   */
  readonly projectName?: string;
  /** How long `getPreview` waits for one response. @default 3000 */
  readonly previewCheckTimeoutMs?: number;
  /** Extra environment for sandboxed processes, merged over the forwarded allowlist. */
  readonly env?: NodeJS.ProcessEnv;
  /**
   * The Node and npm generated apps run on. Omit and it is resolved from the environment —
   * a pin if one was set, `PATH` otherwise (`runtime.ts`).
   *
   * This is the injection seam the desktop shell uses, and the reason nothing under this directory
   * mentions Electron: the shell knows it ships a Node and this driver knows it needs one, and the
   * two meet at a path. Anything that can name a Node binary and an `npm-cli.js` can supply this.
   */
  readonly runtime?: SandboxRuntime;
  /** SIGTERM-to-SIGKILL grace window when stopping a process. @default 5000 */
  readonly stopGraceMs?: number;
}

/**
 * The adapter's own provider type: `SandboxProviderPort` with `boot` narrowed to the local
 * session. Assignable to `SandboxProviderPort` wherever the neutral type is what's wanted, which
 * is what keeps every caller swappable; the narrowing exists so a caller that deliberately
 * constructed the local driver can read `projectRoot`/`previewPort` without a cast.
 */
export interface LocalSandboxProvider extends SandboxProviderPort {
  boot(options?: BootOptions): Promise<LocalSandboxSession>;
}

function buildEnvironment(extra: NodeJS.ProcessEnv | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of FORWARDED_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...extra };
}

/**
 * Build a local sandbox provider.
 *
 * `BootOptions.template` is accepted and ignored. Core calls it a "hint for which base
 * template/image to start from" whose "meaning is adapter-specific" (`core/ports.ts:223-226`) —
 * for E2B it names a VM image, and a local child process has no images. Inventing a meaning for
 * it here would make the two adapters diverge on the one field a caller might reasonably set on
 * both. Scaffolding a starter project is the host's job either way (`sandbox/README.md:139-144`):
 * `mountFiles(LOCAL_VITE_REACT_TEMPLATE)`, then `startProcess('npm', ['run', 'dev'])` — where
 * `'npm'` names {@link LocalSandboxProviderConfig.runtime}'s npm, not one found on `PATH`.
 *
 * The runtime is resolved once here rather than per `boot()`: it is a property of the machine and
 * the process, not of an app, and resolving it at construction means a bad explicit pin fails at
 * the one call site that mounts this driver instead of on whichever app happens to boot first.
 */
export function createLocalSandboxProvider(
  config: LocalSandboxProviderConfig,
): LocalSandboxProvider {
  /**
   * Ports handed out by this provider, shared across every `boot()`.
   *
   * `allocatePort` probes by binding port 0 and closing it, so between the probe and the dev
   * server actually binding, the OS is free to hand the same port to the next probe. Passing a
   * shared `reserved` set is how `@jini-ai/sidecar` closes that window — its default is a fresh
   * `Set` per call (`sidecar/src/port.ts:105-111`), which would defeat it. Two apps previewing at
   * once is Stage 5b's whole point, so this matters before that stage exists.
   */
  const reservedPorts = new Set<number>();
  const environment = buildEnvironment(config.env);
  const runtime = config.runtime ?? resolveSandboxRuntime();

  return {
    async boot(_options?: BootOptions): Promise<LocalSandboxSession> {
      const projectRoot = resolveInsideRoot(
        config.rootDir,
        config.projectName ?? `app-${randomUUID()}`,
      );

      let previewPort: number;
      try {
        const allocation = await allocatePort({
          host: '127.0.0.1',
          label: 'sandbox-preview',
          reserved: reservedPorts,
        });
        previewPort = allocation.port;
      } catch (error) {
        // Categorized directly rather than through `errors.ts`: `allocatePort` rejects with a
        // plain `Error` on exhaustion, not an `ErrnoException`, so there is no code to map. Core
        // names `'port-in-use'` as the provider-level reason for "a pre-boot port conflict a
        // `local` adapter can detect early" (`core/ports.ts:228-234`), which is what running out
        // of free loopback ports is.
        throw new SandboxOperationError(
          'port-in-use',
          'Failed to allocate a sandbox preview port',
          { cause: error },
        );
      }

      return await createLocalSession({
        projectRoot,
        previewPort,
        previewCheckTimeoutMs: config.previewCheckTimeoutMs ?? DEFAULT_PREVIEW_CHECK_TIMEOUT_MS,
        env: { ...environment, PORT: String(previewPort) },
        runtime,
        ...(config.stopGraceMs === undefined ? {} : { stopGraceMs: config.stopGraceMs }),
      });
    },
  };
}
