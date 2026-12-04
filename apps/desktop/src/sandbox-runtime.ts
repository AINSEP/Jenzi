/**
 * @module sandbox-runtime
 *
 * The desktop shell's answer to "which Node do generated apps run on".
 *
 * The server side of this is `apps/server/src/sandbox/runtime.ts`, and it deliberately does not
 * know Electron exists — it reads two environment variables naming a Node binary and an
 * `npm-cli.js`. This module is what puts values in them. The split is the point: the sandbox driver
 * is the replaceable part (`local-provider.ts`'s header), and a driver that imported a GUI
 * framework to find an interpreter would not be replaceable at all.
 *
 * Two facts do the work here, both measured rather than assumed:
 *
 *  1. **Electron's own binary is a Node.** Run with `ELECTRON_RUN_AS_NODE=1` it starts as plain
 *     Node — measured at v24.20.0 for electron 43.6.0, against v24.2.0 on this machine's `PATH`.
 *     So nothing extra has to be shipped to have a known Node: the app already contains one, and
 *     it is the same one on every machine that installs the app.
 *  2. **Electron does not ship npm.** Its `dist` contains no npm at any path; `require.resolve` for
 *     `npm/bin/npm-cli.js` fails inside it. npm is ordinary JavaScript, so the fix is to vendor the
 *     package (`npm` in this app's `dependencies`) and hand its entry point to that Node. This is a
 *     real dependency that had to be added, not something inherited for free.
 *
 * Why a generated shell script rather than passing Electron's path straight through:
 * Two requirements that a bare path cannot meet.
 *  - `ELECTRON_RUN_AS_NODE=1` has to be set on *every* invocation, including ones neither this
 *    module nor the sandbox driver ever sees — anything the generated app spawns for itself.
 *  - The file's basename has to be `node`. The sandbox prepends its directory to `PATH` so that
 *    `#!/usr/bin/env node` shebangs resolve to the pinned runtime; `node_modules/.bin/vite` is one,
 *    which means without this the dev server would run on a different Node than the `npm install`
 *    that produced it.
 * A two-line `exec` wrapper satisfies both, and is inspectable by anyone wondering what their
 * machine is running.
 *
 * Scope of the containment claim: none. The shim lives under `dataDir`, which model-authored code
 * running in a sandbox can already write to, so it could be replaced. That is not a new hole — such
 * code runs as this user and could equally rewrite the user's shell profile (`local-provider.ts`
 * enumerates the rest). The shim pins the runtime against *accident*, which is the problem it was
 * built for, and against nothing else.
 *
 * POSIX only, matching `child-process.ts`'s stated limit: a `#!/bin/sh` script is not executable on
 * Windows, so {@link prepareSandboxRuntime} declines to pin there rather than writing a file that
 * would fail at spawn time.
 */
import { access, chmod, mkdir, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';

/** Read by `apps/server/src/sandbox/runtime.ts`. Duplicated as literals rather than imported:
 *  this app has no dependency on `@jenzi/server`, and inventing one to share two strings would be a
 *  worse coupling than the strings are. */
const PINNED_NODE_BIN_ENV = 'JENZI_SANDBOX_NODE_BIN';
const PINNED_NPM_CLI_ENV = 'JENZI_SANDBOX_NPM_CLI';

/** `rwxr-xr-x`. The shim has to be executable to be a `PATH` entry at all. */
const SHIM_MODE = 0o755;

export interface SandboxRuntimePin {
  /** The generated `node` shim, or `undefined` when this platform gets no pin. */
  readonly nodeBinPath: string | undefined;
  /** The vendored `npm-cli.js`, or `undefined` when the vendored tree is missing. */
  readonly npmCliPath: string | undefined;
  /** Merge into the daemon's environment. Empty when nothing could be pinned, which leaves the
   *  server on its documented `PATH` fallback rather than on a half-set pin. */
  readonly env: Readonly<Record<string, string>>;
  /** One line for the boot log. A pin that silently did not happen is the failure mode worth
   *  making visible, since everything keeps working — just on a different Node. */
  readonly summary: string;
}

export interface PrepareSandboxRuntimeOptions {
  /** Jenzi's data directory. The shim is written under `<dataDir>/runtime/bin/`. */
  readonly dataDir: string;
  /** This app's root (the directory holding its `package.json`), for the vendored npm. */
  readonly appRoot: string;
  /**
   * The binary to run as Node. `process.execPath` in the Electron main process, which is Electron
   * itself; a parameter rather than a read so this module needs no Electron to be tested.
   */
  readonly electronBin: string;
  /** Defaults to `process.platform`. */
  readonly platform?: NodeJS.Platform;
}

/**
 * Quote a path for safe interpolation into a `sh` single-quoted string.
 *
 * Total, not best-effort: single quotes in POSIX shell suppress every metacharacter including
 * newlines, and the only sequence they cannot contain is a single quote, which is handled by
 * closing, escaping, and reopening. An installation path with a quote in it is unlikely and would
 * otherwise produce a shim that is silently syntactically wrong.
 */
export function shellSingleQuote(value: string): string {
  return `'${value.split("'").join(`'\\''`)}'`;
}

/** The shim's contents. Pure, so the generated script can be asserted directly. */
export function renderNodeShim(electronBin: string): string {
  return [
    '#!/bin/sh',
    '# Generated by Jenzi. Runs Electron\'s embedded Node as plain `node`.',
    '# Source: apps/desktop/src/sandbox-runtime.ts — edits here are overwritten on next launch.',
    `exec env ELECTRON_RUN_AS_NODE=1 ${shellSingleQuote(electronBin)} "$@"`,
    '',
  ].join('\n');
}

/** True if `candidate` exists and is readable. */
async function isReadable(candidate: string): Promise<boolean> {
  try {
    await access(candidate, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Write the `node` shim and locate the vendored npm, returning the environment that pins both.
 *
 * Rewritten on every launch rather than written once: it costs a few hundred bytes, and it is what
 * makes an Electron upgrade — which changes the path baked into the script — self-healing instead
 * of a stale shim pointing at a version that is no longer installed.
 *
 * Degrades rather than throws. A missing vendored npm pins Node and leaves npm unset, and an
 * unwritable `dataDir` pins nothing; both leave the server on its `PATH` fallback, which is a
 * working configuration. Refusing to open the app because generated apps would run on the user's
 * own Node would trade a small, reported problem for a total one.
 *
 * @param options - See {@link PrepareSandboxRuntimeOptions}.
 * @returns The pin, with `summary` describing what actually happened.
 * @complexity O(1) — one directory create, one file write, one chmod, one stat.
 */
export async function prepareSandboxRuntime(
  options: PrepareSandboxRuntimeOptions,
): Promise<SandboxRuntimePin> {
  const platform = options.platform ?? process.platform;
  const npmCli = path.join(options.appRoot, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const npmCliPath = (await isReadable(npmCli)) ? npmCli : undefined;

  if (platform === 'win32') {
    return {
      nodeBinPath: undefined,
      npmCliPath: undefined,
      env: {},
      summary: 'sandbox runtime not pinned (win32 is unsupported by the local sandbox driver)',
    };
  }

  const binDir = path.join(options.dataDir, 'runtime', 'bin');
  const nodeBinPath = path.join(binDir, 'node');
  try {
    await mkdir(binDir, { recursive: true });
    await writeFile(nodeBinPath, renderNodeShim(options.electronBin), 'utf8');
    await chmod(nodeBinPath, SHIM_MODE);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      nodeBinPath: undefined,
      npmCliPath,
      env: {},
      summary: `sandbox runtime not pinned (could not write ${nodeBinPath}: ${reason})`,
    };
  }

  const env: Record<string, string> = { [PINNED_NODE_BIN_ENV]: nodeBinPath };
  if (npmCliPath !== undefined) env[PINNED_NPM_CLI_ENV] = npmCliPath;

  return {
    nodeBinPath,
    npmCliPath,
    env,
    summary:
      npmCliPath === undefined
        ? `sandbox node pinned to ${nodeBinPath}, but no vendored npm was found at ${npmCli} — run 'npm install' in apps/desktop`
        : `sandbox runtime pinned to ${nodeBinPath} with npm from ${npmCliPath}`,
  };
}
