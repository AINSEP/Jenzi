/**
 * @file `SandboxSession`, implemented against a directory and child processes on this machine.
 *
 * Purpose:
 * The local counterpart to `@jini-ai/sandbox`'s `wrap-e2b-sandbox.ts`. Same nine verbs, same
 * error type, same path conventions; the only thing that changes is that "the sandbox" is a
 * folder and some processes owned by this user instead of a Firecracker microVM. That is the
 * whole point of taking the port first — see `local-provider.ts`'s header for what this does and
 * does not buy.
 *
 * Where this deliberately differs from the E2B adapter, and why:
 *
 *  - **Every spawned process is tracked for teardown, not only `startProcess` ones.** E2B tracks
 *    only background processes because `handle.kill()` destroys the VM and takes any in-flight
 *    `npm install` with it. Nothing here does that, so an install still running when the session
 *    tears down would be orphaned. `core/ports.ts:205-215` states a floor ("every process this
 *    session started via `startProcess` is killed"), not a ceiling.
 *  - **`onFileChange` suppresses the caller's own `mountFiles` writes.** The port defines the
 *    event as a change "the sandbox made on its own… Not a notification of changes the host made
 *    through `mountFiles`" (`core/ports.ts:92-97`). E2B gets that partly for free; `fs.watch`
 *    reports every write including ours, so the suppression below is what makes the contract
 *    true. It is a time-window heuristic and is documented as one.
 *  - **`node` and `npm` name the session's runtime, not whatever is on `PATH`.** The E2B
 *    adapter runs inside an image that already fixes both. There is no image here, so the two
 *    command names are resolved through `runtime.ts` before anything is spawned, and the runtime's
 *    `bin` directory goes in front of `PATH` so nested `#!/usr/bin/env node` shebangs agree. See
 *    that file's header for why pinning only the direct child would pin almost nothing.
 *  - **`rename` is disambiguated rather than guessed.** E2B maps `rename` to `'modified'` because
 *    its event carries one path and no old/new pair (`wrap-e2b-sandbox.ts:106-113`). `fs.watch`'s
 *    `'rename'` covers create and delete, and one `existsSync` tells them apart, so this adapter
 *    reports the truth instead of the conservative fallback.
 */
import { watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { SandboxOperationError } from '@jini-ai/sandbox/core';
import type {
  CommandResult,
  FileChangeEvent,
  FileChangeKind,
  PreviewTarget,
  ProcessHandle,
  RunCommandOptions,
  SandboxSession,
  Unsubscribe,
} from '@jini-ai/sandbox/core';

import { spawnInProject } from './child-process.ts';
import type { SpawnedProcess } from './child-process.ts';
import { toSandboxError } from './errors.ts';
import type { EnoentMeaning } from './errors.ts';
import { isExcludedPath, resolveInsideRoot, toRelativePosixPath } from './project-root.ts';
import { runtimeCommand, runtimeEnv } from './runtime.ts';
import type { SandboxRuntime } from './runtime.ts';

/** Mirrors the E2B adapter's `MAX_LIST_DEPTH` (`wrap-e2b-sandbox.ts:54`) so both adapters return
 *  the same list for the same tree. A bound rather than an unbounded walk for the reason stated
 *  there: nothing stops `listFiles` being pointed at a directory containing a much larger one. */
const MAX_LIST_DEPTH = 20;

/**
 * How long a `mountFiles` write stays exempt from `onFileChange`.
 *
 * A heuristic, and unavoidably so: the filesystem reports a write without saying who made it, and
 * one `writeFile` can surface as both a `rename` and a `change`. The window has to outlast the
 * gap between the write returning and the watcher firing (sub-millisecond in practice) without
 * being long enough to swallow a genuine dev-server rewrite of the same file. A caller that needs
 * exactness should compare content, not trust this.
 */
const SELF_WRITE_SUPPRESSION_MS = 250;

/** SIGTERM-to-SIGKILL grace window for a process being stopped. Vite flushes and exits well
 *  inside this; the escalation exists for a process that ignores SIGTERM entirely. */
const DEFAULT_STOP_GRACE_MS = 5_000;

export interface LocalSessionConfig {
  /** Absolute path to the project root. Created if absent; never deleted. */
  readonly projectRoot: string;
  /** The port `getPreview` checks, and the value exported as `PORT` to every spawned process. */
  readonly previewPort: number;
  /** How long `getPreview` waits for one response before deciding nothing is listening. */
  readonly previewCheckTimeoutMs: number;
  /** Environment for every spawned process. See `local-provider.ts` on why this is not
   *  `process.env`. The runtime's `bin` directory is prepended to its `PATH` below, so callers
   *  pass the environment they mean and do not have to know how the pin is applied. */
  readonly env: NodeJS.ProcessEnv;
  /** The Node and npm this session's processes run on. Resolved by the provider, never here —
   *  a session that picked its own interpreter would be a second source of truth for the one
   *  decision this driver exists to stop making implicitly. */
  readonly runtime: SandboxRuntime;
  /** SIGTERM-to-SIGKILL grace window. */
  readonly stopGraceMs?: number;
}

/**
 * A `SandboxSession` plus the two facts only a local backend has. Widening the *adapter's* return
 * type is what `core/ports.ts:218-226` prescribes — "provider-specific options belong on each
 * adapter's own constructor or options type" — and code written against `SandboxProviderPort`
 * still sees only the neutral surface, which is what keeps the driver swappable.
 */
export interface LocalSandboxSession extends SandboxSession {
  readonly projectRoot: string;
  readonly previewPort: number;
}

/** Re-throws a `SandboxOperationError` unchanged and wraps anything else. Without this, a
 *  deliberate `'permission-denied'` from `resolveInsideRoot` would be re-wrapped as `'unknown'`
 *  by the enclosing catch and a path-traversal refusal would reach the caller mislabelled. */
function asSandboxError(error: unknown, message: string, enoent: EnoentMeaning): never {
  if (error instanceof SandboxOperationError) throw error;
  throw toSandboxError(error, message, enoent);
}

/** Recursive, depth-bounded, exclusion-filtered file walk. Symlinks are skipped, matching the
 *  E2B adapter's `entry.type === 'file'` filter, which excludes its `'symlink'` kind. */
async function collectFiles(
  directory: string,
  projectRoot: string,
  depth: number,
  found: string[],
): Promise<void> {
  if (depth > MAX_LIST_DEPTH) return;
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    const relative = toRelativePosixPath(projectRoot, absolute);
    if (isExcludedPath(relative)) continue;
    if (entry.isDirectory()) {
      await collectFiles(absolute, projectRoot, depth + 1, found);
    } else if (entry.isFile()) {
      found.push(relative);
    }
  }
}

export async function createLocalSession(
  config: LocalSessionConfig,
): Promise<LocalSandboxSession> {
  const { projectRoot, previewPort, previewCheckTimeoutMs, runtime } = config;
  const stopGraceMs = config.stopGraceMs ?? DEFAULT_STOP_GRACE_MS;
  // Applied here rather than at the provider so that every path into this session — including a
  // caller constructing it directly — gets an environment consistent with the runtime it passed.
  const env = runtimeEnv(runtime, config.env);

  try {
    await mkdir(projectRoot, { recursive: true });
  } catch (error) {
    throw toSandboxError(error, 'Failed to create the sandbox project root', 'unavailable');
  }

  const fileChangeListeners = new Set<(event: FileChangeEvent) => void>();
  /** Project-root-relative path -> the timestamp after which its `mountFiles` exemption lapses. */
  const selfWrites = new Map<string, number>();
  /** Every process this session spawned that has not been stopped yet. */
  const running = new Set<SpawnedProcess>();

  const suppressSelfWrite = (relative: string): void => {
    selfWrites.set(relative, Date.now() + SELF_WRITE_SUPPRESSION_MS);
  };

  const isSelfWrite = (relative: string): boolean => {
    const until = selfWrites.get(relative);
    if (until === undefined) return false;
    if (Date.now() > until) {
      selfWrites.delete(relative);
      return false;
    }
    return true;
  };

  let watcher: FSWatcher;
  try {
    watcher = watch(projectRoot, { recursive: true }, (eventType, filename) => {
      if (filename === null) return;
      const relative = filename.split(path.sep).join('/');
      if (isExcludedPath(relative)) return;
      if (isSelfWrite(relative)) return;
      const kind: FileChangeKind =
        eventType === 'change'
          ? 'modified'
          : existsSync(path.join(projectRoot, relative))
            ? 'created'
            : 'deleted';
      const event: FileChangeEvent = { path: relative, kind };
      for (const listener of fileChangeListeners) listener(event);
    });
  } catch (error) {
    throw toSandboxError(
      error,
      'Failed to start watching the sandbox project root',
      'unavailable',
    );
  }

  /** Resolves the command against the runtime, spawns, tracks for teardown, untracks on exit. */
  const track = (command: string, args: readonly string[], collectOutput: boolean): SpawnedProcess => {
    const resolved = runtimeCommand(runtime, command, args);
    const spawned = spawnInProject(resolved.command, resolved.args, { cwd: projectRoot, env, collectOutput });
    running.add(spawned);
    void spawned.exited.then(
      () => running.delete(spawned),
      () => running.delete(spawned),
    );
    return spawned;
  };

  /**
   * Runs a command to completion. A non-zero exit resolves rather than rejects — `CommandResult`
   * carries `exitCode` precisely so a caller can read it, and the E2B adapter behaves the same
   * way (`wrap-e2b-sandbox.ts:221-231` only throws when the transport itself throws). A failing
   * `npm install` is information for the caller, not an exception.
   */
  const runToCompletion = async (
    command: string,
    args: readonly string[],
    options: RunCommandOptions | undefined,
    failureMessage: string,
  ): Promise<CommandResult> => {
    try {
      const spawned = track(command, args, true);
      const onOutput = options?.onOutput;
      if (onOutput !== undefined) spawned.onOutput(onOutput);
      return await spawned.exited;
    } catch (error) {
      asSandboxError(error, failureMessage, 'unavailable');
    }
  };

  return {
    projectRoot,
    previewPort,

    async mountFiles(files) {
      if (files.length === 0) return;
      try {
        await Promise.all(
          files.map(async (file) => {
            const absolute = resolveInsideRoot(projectRoot, file.path);
            suppressSelfWrite(toRelativePosixPath(projectRoot, absolute));
            await mkdir(path.dirname(absolute), { recursive: true });
            await writeFile(absolute, file.content);
          }),
        );
      } catch (error) {
        asSandboxError(error, 'Failed to write files into the sandbox', 'unavailable');
      }
    },

    async readFile(filePath) {
      try {
        // `Buffer` already extends `Uint8Array`, which is exactly why the port chose that type
        // (`core/ports.ts:59-61`) — returned as-is rather than copied.
        return await readFile(resolveInsideRoot(projectRoot, filePath));
      } catch (error) {
        asSandboxError(error, `Failed to read ${filePath}`, 'not-found');
      }
    },

    async listFiles(directory) {
      const base = resolveInsideRoot(projectRoot, directory ?? '.');
      const found: string[] = [];
      try {
        await collectFiles(base, projectRoot, 0, found);
      } catch (error) {
        asSandboxError(error, `Failed to list files under ${directory ?? '.'}`, 'not-found');
      }
      return found;
    },

    async runCommand(command, args = [], options) {
      return await runToCompletion(command, args, options, `Command failed: ${command}`);
    },

    async installDependencies(packages, options) {
      // `'npm'` is a name the runtime resolves, not a PATH lookup — `runtime.ts`'s
      // `RUNTIME_COMMANDS`. On a machine with no npm this rejects with `'unavailable'` naming the
      // environment variables that fix it, instead of an ENOENT for a binary the caller never
      // asked for by path.
      const args = packages && packages.length > 0 ? ['install', ...packages] : ['install'];
      return await runToCompletion('npm', args, options, 'npm install failed');
    },

    async startProcess(command, args = []): Promise<ProcessHandle> {
      const spawned = track(command, args, false);
      return {
        async kill() {
          await spawned.stop(stopGraceMs);
        },
        onOutput(listener): Unsubscribe {
          return spawned.onOutput(listener);
        },
      };
    },

    async getPreview(): Promise<PreviewTarget> {
      // Loopback, never `0.0.0.0`: the preview is for this machine, and the code behind it was
      // written by a model. Matching `local-template.ts`'s `server.host`.
      const url = `http://127.0.0.1:${previewPort}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), previewCheckTimeoutMs);
      try {
        // One bounded check, not a retry loop — the retry policy belongs to the caller, the same
        // decision the E2B adapter documents at `wrap-e2b-sandbox.ts:61-62`. Any HTTP response,
        // including a 404, proves something is listening; only a transport failure does not.
        await fetch(url, { method: 'HEAD', signal: controller.signal });
      } catch (error) {
        throw new SandboxOperationError(
          'timeout',
          `Sandbox preview at ${url} is not responding yet`,
          { cause: error },
        );
      } finally {
        clearTimeout(timer);
      }
      return { url };
    },

    onFileChange(listener): Unsubscribe {
      fileChangeListeners.add(listener);
      return () => fileChangeListeners.delete(listener);
    },

    async teardown() {
      // Best-effort, every process gets a stop attempt regardless of whether another fails —
      // same posture as the E2B adapter's `teardown`.
      await Promise.allSettled([...running].map((spawned) => spawned.stop(stopGraceMs)));
      running.clear();
      fileChangeListeners.clear();
      watcher.close();
      // Nothing below this line touches the filesystem, and nothing may be added that does.
      // `core/ports.ts:205-215` makes it contract: on a local adapter the project root IS the
      // user's real directory, so `teardown` "must not touch the filesystem at all beyond
      // stopping the processes it started". Deleting the workspace here would delete the app the
      // user just built.
    },
  };
}
