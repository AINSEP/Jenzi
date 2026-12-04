/**
 * @file Which Node and which npm a sandboxed app runs on.
 *
 * Purpose:
 * A generated app is a Vite/React project. It has to `npm install` its own dependencies and run
 * its own dev server, so a Node and an npm are as much a part of the product as the template is.
 * Before this file, both came from `PATH`: `spawnInProject('npm', …)` resolved whatever the user
 * happened to have, and a machine with no Node could not run a generated app at all. That makes
 * the user's toolchain an undeclared dependency of Jenzi's output — the same app scaffolds
 * differently, or not at all, depending on a version nobody chose.
 *
 * What this file is:
 * A *description* of a runtime — a Node binary, an npm entry point, and the directory to put in
 * front of `PATH` — plus the resolution rules for producing one. It is data and pure functions.
 * It launches nothing.
 *
 * What this file deliberately does not know:
 * Where a pinned runtime comes from. The desktop shell has an obvious one (its own Electron binary
 * under `ELECTRON_RUN_AS_NODE=1` is a Node), but naming Electron here would put a GUI framework
 * inside a driver whose entire justification is being swappable — see `local-provider.ts`'s header.
 * The shell decides, and says so through {@link PINNED_NODE_BIN_ENV}. This file only reads.
 *
 * Why the `PATH` fallback stays:
 * `pnpm --filter @jenzi/server dev` starts the daemon with no desktop shell anywhere, and that has
 * to keep working. `PATH` is therefore not a bug to be deleted but the documented answer for a
 * server nobody pinned a runtime for — demoted from "the only mechanism" to "the last branch".
 *
 * Why the `PATH` prefix matters as much as the binary:
 * Pinning only the process this driver spawns pins almost nothing. `npm run dev` runs `vite`
 * through `node_modules/.bin/vite`, whose shebang is `#!/usr/bin/env node`, and every other tool
 * the generated app shells out to does the same. Unless a `node` that *is* the pinned runtime sits
 * at the front of `PATH`, the pin stops at the first nested process and the user's Node quietly
 * takes over again. {@link runtimeEnv} is what closes that; {@link SandboxRuntime.binDir} is only
 * useful because the file inside it is named `node`.
 */
import { accessSync, constants, realpathSync } from 'node:fs';
import path from 'node:path';

import { SandboxOperationError } from '@jini-ai/sandbox/core';

/** Absolute path to a Node-compatible binary. Its basename must be `node` — see the file header
 *  on why the `PATH` prefix, not the binary alone, is what makes a pin stick. */
export const PINNED_NODE_BIN_ENV = 'JENZI_SANDBOX_NODE_BIN';

/** Absolute path to npm's CLI entry (`npm-cli.js`), executed *by* {@link PINNED_NODE_BIN_ENV}.
 *  Separate from the binary because a runtime can ship Node without shipping npm, which is exactly
 *  what Electron does. */
export const PINNED_NPM_CLI_ENV = 'JENZI_SANDBOX_NPM_CLI';

/**
 * Command names this driver resolves to the runtime instead of to `PATH`.
 *
 * A caller writing `runCommand('npm', ['install'])` means "the package manager", not "the file
 * called npm that happens to be on this machine's PATH" — and the whole point of pinning is that
 * the second reading stops being the answer. `node` is here for the same reason: a generated app's
 * `runCommand('node', …)` must not reach a different interpreter than its `npm install` did.
 *
 * The escape hatch is that this matches the *name* only. An absolute or relative path is spawned
 * verbatim, so a caller that genuinely wants some other binary can still say so.
 */
const RUNTIME_COMMANDS: ReadonlySet<string> = new Set(['node', 'npm']);

/**
 * A Node and npm for sandboxed processes. Every field is a description, never a handle.
 *
 * `npmCli` and `binDir` are optional because resolution is allowed to half-succeed: a machine can
 * have a Node with no discoverable npm beside it, and that should break `npm install` when it is
 * attempted rather than prevent the daemon from starting. See {@link resolveSandboxRuntime}.
 */
export interface SandboxRuntime {
  /**
   * Program to spawn for anything Node-shaped. An absolute path when one was resolved; the bare
   * name `node` when nothing could be found, in which case the spawn's own ENOENT handling
   * (`child-process.ts`) reports the failure with the message it already has for a missing binary.
   */
  readonly nodeBin: string;
  /** npm's CLI entry, run as an argument to {@link nodeBin}. `undefined` when none was found. */
  readonly npmCli: string | undefined;
  /** Directory holding a `node` named exactly that, prepended to `PATH` by {@link runtimeEnv}. */
  readonly binDir: string | undefined;
  /** One line naming where this came from, for boot logs and for the error text when npm is
   *  missing. The difference between "pinned by the desktop shell" and "found on PATH" is the
   *  first thing worth knowing when a generated app behaves differently on two machines. */
  readonly source: string;
}

/** Injectable existence probe, so resolution is testable without a filesystem. */
export type ExecutableProbe = (candidate: string) => boolean;

/** True if `candidate` is present and executable. Any error means "not usable", which is the only
 *  distinction a caller can act on — a path that exists but cannot be executed is as unusable as
 *  one that is absent. */
export function isExecutable(candidate: string): boolean {
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** True if `candidate` is present and readable. npm's CLI is JavaScript handed to Node, so it
 *  needs no execute bit of its own. */
function isReadable(candidate: string): boolean {
  try {
    accessSync(candidate, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * First executable named `program` across a `PATH` string, or `undefined`.
 *
 * Written out rather than shelling to `which`: this runs during provider construction, and a
 * synchronous subprocess for something that is three string operations and a stat is a poor trade.
 * Empty `PATH` entries mean the current directory to a POSIX shell; they are skipped instead,
 * because resolving the sandbox's interpreter relative to a working directory that holds
 * model-authored files is not a behaviour worth reproducing.
 *
 * @complexity O(n) stats for n `PATH` entries, short-circuiting on the first hit.
 */
export function findOnPath(
  program: string,
  pathValue: string | undefined,
  probe: ExecutableProbe = isExecutable,
): string | undefined {
  for (const entry of (pathValue ?? '').split(path.delimiter)) {
    if (entry.length === 0) continue;
    const candidate = path.join(entry, program);
    if (probe(candidate)) return candidate;
  }
  return undefined;
}

/**
 * npm's CLI entry for a given Node binary, by the layout every mainstream Node distribution shares:
 * `<prefix>/bin/node` alongside `<prefix>/lib/node_modules/npm/bin/npm-cli.js`. Homebrew, nvm, the
 * official installers and the Docker images all place it there.
 *
 * Both the literal path and the symlink-resolved one are tried, and in that order. Homebrew is the
 * case that needs it: `/usr/local/bin/node` is a link into `/usr/local/Cellar/node/<version>/`, and
 * both `/usr/local/lib/node_modules/npm` and the Cellar copy exist. Preferring the literal path
 * keeps the answer stable across a Homebrew upgrade that repoints the link.
 *
 * Returns `undefined` rather than guessing when neither exists. A wrong `npm-cli.js` is worse than
 * none: it would run, and it would install with a package manager nobody chose.
 */
function findNpmCliFor(nodeBin: string, exists: ExecutableProbe): string | undefined {
  const suffix = path.join('lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const candidates = [nodeBin];
  try {
    const real = realpathSync(nodeBin);
    if (real !== nodeBin) candidates.push(real);
  } catch {
    /* Unreadable link, or the bare name `node`; the literal path is still worth trying. */
  }
  for (const candidate of candidates) {
    const resolved = path.join(path.dirname(path.dirname(candidate)), suffix);
    if (exists(resolved)) return resolved;
  }
  return undefined;
}

export interface ResolveSandboxRuntimeOptions {
  /** Defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv;
  /** Executable probe, for tests. Defaults to a real `access` check. */
  readonly isExecutableFile?: ExecutableProbe;
  /** Readable probe for `npm-cli.js`, for tests. Defaults to a real `access` check. */
  readonly isReadableFile?: ExecutableProbe;
}

/**
 * Resolve the runtime sandboxed apps will use.
 *
 * Precedence, highest first:
 * 1. **{@link PINNED_NODE_BIN_ENV}** — an explicit pin. Missing or non-executable is thrown, not
 *    degraded: someone said which runtime to use, and quietly running a different one is the exact
 *    failure this file exists to prevent. {@link PINNED_NPM_CLI_ENV} is validated the same way when
 *    set, and may be omitted for a runtime that genuinely has npm beside it.
 * 2. **`PATH`** — the documented fallback for a daemon started outside the desktop shell. Both the
 *    binary and npm may come back unresolved here, and that is reported at the point of use.
 *
 * The asymmetry is deliberate. An explicit pin that does not resolve is an operator error and
 * should be loud at startup. An absent `PATH` runtime is an ordinary property of a machine, and
 * should stop generated apps from running without stopping the daemon that serves everything else.
 *
 * @param options - See {@link ResolveSandboxRuntimeOptions}. All fields optional.
 * @returns A description of the runtime. Never partially valid in a way callers must re-check;
 *  `undefined` fields are the failure signal and {@link runtimeCommand} turns them into errors.
 * @throws SandboxOperationError `'unavailable'` when an explicit pin names a path that is not
 *  usable.
 * @complexity O(n) filesystem stats for n `PATH` entries; O(1) on the pinned branch.
 */
export function resolveSandboxRuntime(options: ResolveSandboxRuntimeOptions = {}): SandboxRuntime {
  const env = options.env ?? process.env;
  const canExecute = options.isExecutableFile ?? isExecutable;
  const canRead = options.isReadableFile ?? isReadable;

  const pinnedNode = (env[PINNED_NODE_BIN_ENV] ?? '').trim();
  if (pinnedNode.length > 0) {
    if (!canExecute(pinnedNode)) {
      throw new SandboxOperationError(
        'unavailable',
        `${PINNED_NODE_BIN_ENV} is set to ${pinnedNode}, which is not an executable file`,
      );
    }
    const pinnedNpm = (env[PINNED_NPM_CLI_ENV] ?? '').trim();
    if (pinnedNpm.length > 0 && !canRead(pinnedNpm)) {
      throw new SandboxOperationError(
        'unavailable',
        `${PINNED_NPM_CLI_ENV} is set to ${pinnedNpm}, which is not a readable file`,
      );
    }
    return {
      nodeBin: pinnedNode,
      npmCli: pinnedNpm.length > 0 ? pinnedNpm : findNpmCliFor(pinnedNode, canRead),
      binDir: path.dirname(pinnedNode),
      source: `pinned by ${PINNED_NODE_BIN_ENV}`,
    };
  }

  const found = findOnPath('node', env.PATH, canExecute);
  if (found === undefined) {
    return {
      nodeBin: 'node',
      npmCli: undefined,
      binDir: undefined,
      source: 'unresolved (no node on PATH, and no runtime was pinned)',
    };
  }
  return {
    nodeBin: found,
    npmCli: findNpmCliFor(found, canRead),
    binDir: path.dirname(found),
    source: `found on PATH at ${found}`,
  };
}

/**
 * Rewrite one spawn request against the runtime.
 *
 * `npm` becomes `<nodeBin> <npmCli> …` because npm is plain JavaScript with no interpreter of its
 * own — running it is always "hand this script to a Node". `node` becomes `<nodeBin> …`. Anything
 * else, including any path-shaped command, is returned untouched.
 *
 * This is the single place a command name stops meaning "look on PATH", which is why it is a pure
 * function taking a runtime rather than a lookup the session does inline: the mapping is the
 * product decision, and it should be readable in one place and assertable without a child process.
 *
 * @param runtime - The resolved runtime.
 * @param command - Command name or path as the caller wrote it.
 * @param args - The caller's arguments, unmodified.
 * @returns The argv to actually spawn.
 * @throws SandboxOperationError `'unavailable'` when `npm` was asked for and none was found. The
 *  message names both environment variables, because on a machine without npm those are the fix.
 */
export function runtimeCommand(
  runtime: SandboxRuntime,
  command: string,
  args: readonly string[],
): { readonly command: string; readonly args: readonly string[] } {
  if (!RUNTIME_COMMANDS.has(command)) return { command, args };
  if (command === 'node') return { command: runtime.nodeBin, args };

  const { npmCli } = runtime;
  if (npmCli === undefined) {
    throw new SandboxOperationError(
      'unavailable',
      `No npm is available to the sandbox (runtime: ${runtime.source}). ` +
        `Set ${PINNED_NPM_CLI_ENV} to an npm-cli.js, or ${PINNED_NODE_BIN_ENV} to a Node with npm installed beside it.`,
    );
  }
  return { command: runtime.nodeBin, args: [npmCli, ...args] };
}

/**
 * `env` with the runtime's `bin` directory in front of `PATH`.
 *
 * The reason this is not optional is in the file header: without it the pin covers only the
 * process this driver spawns directly, and `npm run dev` -> `node_modules/.bin/vite` ->
 * `#!/usr/bin/env node` walks straight back out to the user's Node one level down. Prepending is
 * also why {@link SandboxRuntime.binDir} is only meaningful when it contains a file named `node`.
 *
 * Returns a new object; the input is not mutated.
 */
export function runtimeEnv(
  runtime: SandboxRuntime,
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const { binDir } = runtime;
  if (binDir === undefined) return { ...env };
  const existing = env.PATH ?? '';
  return {
    ...env,
    PATH: existing.length > 0 ? `${binDir}${path.delimiter}${existing}` : binDir,
  };
}
