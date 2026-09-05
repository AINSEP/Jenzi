/**
 * @file Keeping a caller-supplied relative path inside the project root.
 *
 * Purpose:
 * On the E2B adapter a bad path can only damage a disposable microVM. On this one the project
 * root is a real directory on the machine running the server, and the paths reaching
 * `mountFiles`/`readFile`/`listFiles` are LLM-authored — `../../.ssh/authorized_keys` is a
 * plausible generated path, not a hypothetical. Every path crossing the port is resolved and
 * checked against the root before any filesystem call happens.
 *
 * What this is NOT:
 * A containment check on resolved *strings*. It stops traversal via `..` and absolute paths. It
 * does NOT stop a symlink already inside the project root that points outside it, because the
 * check never touches the filesystem. That gap is deliberate and is one of several reasons the
 * local driver is not a security boundary — see `local-provider.ts`'s header. Closing it here
 * would buy a false sense of containment while the far larger hole (the sandboxed process runs
 * as this user, with this user's network, filesystem and environment) stayed wide open.
 */
import path from 'node:path';

import { SandboxOperationError } from '@jini-ai/sandbox/core';

/**
 * Resolve `relativePath` against `projectRoot` and return the absolute path, rejecting anything
 * that lands outside. Rejects with category `'permission-denied'` — core's doc for that category
 * is "the operation was refused for lack of rights", which is what a refused write outside the
 * project root is, and it keeps a traversal attempt distinguishable from a genuine `'not-found'`.
 */
export function resolveInsideRoot(projectRoot: string, relativePath: string): string {
  const root = path.resolve(projectRoot);
  const resolved = path.resolve(root, relativePath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new SandboxOperationError(
      'permission-denied',
      `Path escapes the sandbox project root: ${relativePath}`,
    );
  }
  return resolved;
}

/**
 * Directory names excluded from `listFiles` and from file-change events. Mirrors the E2B
 * adapter's `EXCLUDED_DIR_NAMES` exactly (`wrap-e2b-sandbox.ts:59`) so the two adapters return
 * the same file list for the same project — the "same files in, same observable results out"
 * property `core/ports.ts:34-38` asks of every adapter. `node_modules` matters more here than
 * there: a local `npm install` writes tens of thousands of files into a directory this process
 * is also watching.
 */
const EXCLUDED_DIR_NAMES: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
]);

/** True if any segment of a project-root-relative path is an excluded directory name. */
export function isExcludedPath(relativePath: string): boolean {
  return relativePath.split('/').some((segment) => EXCLUDED_DIR_NAMES.has(segment));
}

/**
 * Normalize an absolute path into the project-root-relative, forward-slash form that
 * `SandboxFile.path` and `FileChangeEvent.path` use. Windows separators are converted rather
 * than passed through, so the paths this adapter emits match the ones the E2B adapter emits for
 * the same tree.
 */
export function toRelativePosixPath(projectRoot: string, absolutePath: string): string {
  return path.relative(projectRoot, absolutePath).split(path.sep).join('/');
}
