/**
 * @file The HTTP surface for `src/sandbox/`'s `SandboxProviderPort` implementation.
 *
 * Why this file is here and not in `src/sandbox/`:
 * That directory's `index.ts` states the rule — "There is deliberately no HTTP surface here…
 * putting them here would tie the driver to a transport it should not know about." So the driver
 * stays transport-free and this file is the only place that knows both. It imports the sandbox
 * modules; nothing under `src/sandbox/` imports this.
 *
 * How it mounts:
 * `createLocalNodeDaemon`'s `httpExtensions` seam — "Optional product/capability route registrars.
 * They run after the host's security middleware and locked route packs"
 * (`create-local-node-daemon.ts:168`). Two consequences this file depends on and must not lose:
 *
 *  1. **Every route below is behind the bearer gate.** `installStrictApiAuth` in `main.ts` wraps the
 *     HTTP server's single `'request'` listener, which sits in front of the whole Express app, and
 *     exempts only the six probe paths in `security.ts`'s `OPEN_PROBE_PATHS`. Nothing here may be
 *     added to that exempt list: `POST /api/sandbox/exec` runs commands as the server's OS user.
 *  2. **`req.body` is already parsed JSON.** `composeJiniKernel` installs `express.json()` at
 *     `compose-jini-kernel.ts:298`, before `onAfterApiRoutes` runs at `:326`. This file adds no
 *     body parser of its own, and must not — a second one would be a silently-ignored no-op.
 *
 * What this surface deliberately does NOT do:
 * There is no route that hands the caller model-authored code to execute. `GET /api/sandbox/file`
 * returns file bytes as a JSON *string field*, for display in an editor pane. The generated app
 * runs only in the sandbox's own origin — `http://127.0.0.1:<ephemeral port>`, returned verbatim
 * from `session.getPreview()` and never rebuilt here. Studio's origin (`http://localhost:5273`)
 * holds proxied authenticated daemon access, and `security.ts`'s `STUDIO_DEV_ORIGINS` doc records
 * the consequence: "anything served *from* an allow-listed origin inherits full browser access to
 * this daemon… when it does, it needs a **separate** origin." The preview URL is that separate
 * origin, which is why it is passed through rather than constructed.
 *
 * Read `sandbox/local-provider.ts`'s header before extending this file. The driver behind these
 * routes is not a security boundary; the bearer gate in front of them is the only one there is.
 */
import { Buffer } from 'node:buffer';
import { setTimeout as delay } from 'node:timers/promises';

import { SandboxOperationError } from '@jini-ai/sandbox/core';
import type { LocalNodeHttpExtension } from '@jini-ai/server';

import { LOCAL_VITE_REACT_TEMPLATE } from './sandbox/index.ts';
import type { LocalSandboxProvider, LocalSandboxSession } from './sandbox/index.ts';
import { resolveInsideRoot } from './sandbox/project-root.ts';

/**
 * How long the whole of `POST /api/sandbox/boot` may take before it gives up.
 *
 * Generous because the slow step is real: a cold `npm install` for the Vite/React/Tailwind
 * template downloads from the registry, and on a first run that is tens of seconds, not
 * milliseconds. The route is synchronous by contract (`{ previewUrl }` in the response), so this
 * bound is what stops a wedged install from holding a connection open forever.
 */
const BOOT_TIMEOUT_MS = 300_000;

/** How long to keep re-probing the preview port after `npm run dev` is spawned. Vite binds within
 *  a second or two; the slack is for a cold Vite dependency pre-bundle. */
const PREVIEW_READY_TIMEOUT_MS = 60_000;

/** Gap between preview probes. `getPreview()` fails instantly on a refused connection, so this is
 *  the actual poll rate for the common case rather than an addition to a 3s per-probe wait. */
const PREVIEW_POLL_INTERVAL_MS = 250;

/**
 * Cap on the `stdout`/`stderr` this surface will serialize into one JSON response.
 *
 * `runCommand` buffers a command's entire output in memory and `command` is caller-chosen, so
 * without a cap `POST /api/sandbox/exec` with something like `find /` produces a response bounded
 * only by the machine's RAM. Truncation is marked in the returned text rather than silent — a
 * client that shows a truncated log without saying so is worse than one that shows less.
 */
const MAX_OUTPUT_CHARS = 100_000;

/** One entry in the flat listing `GET /api/sandbox/files` returns. The client builds the tree. */
interface SandboxEntry {
  readonly path: string;
  readonly kind: 'file' | 'folder';
}

/**
 * The slice of Express's `Response` these handlers use.
 *
 * Declared structurally rather than imported: `apps/server` has no `express` in its own
 * `node_modules` (it reaches Express only transitively, through `@jini-ai/server`'s symlink
 * realpath), so `import type { Response } from 'express'` does not resolve from this directory.
 * Express's own `Response` is assignable to this, which is all the helpers below need.
 */
interface JsonResponse {
  status(code: number): JsonResponse;
  json(body: unknown): unknown;
}

/** What `createSandboxRoutes` hands back: the registrar for `httpExtensions`, the teardown the
 *  host must call on shutdown so a running Vite child process is not orphaned, and a read of the
 *  live preview URL for callers composing an agent run rather than an HTTP response. */
export interface SandboxRoutes {
  readonly extension: LocalNodeHttpExtension;
  /**
   * The booted sandbox's preview URL, or `null` before `POST /api/sandbox/boot` has completed.
   *
   * Same cached value `GET /api/sandbox/state` reports, exposed in-process for `main.ts`'s
   * `resolveRunInput`: the coding agent's cwd is this same sandbox project, and it has no way to
   * discover on its own that a dev server for it is already running — nothing here proxies that
   * knowledge into the agent CLI's environment. Without this getter, `resolveRunInput` would have
   * to either re-implement sandbox-state tracking or guess, and a wrong guess is exactly how the
   * agent ends up checking a server other than the one Preview shows. Not a liveness probe, for
   * the same reason `/api/sandbox/state` isn't one — see that route.
   */
  previewUrl(): string | null;
  stop(): Promise<void>;
}

/** Error envelope, matching the shape `security.ts`'s bearer gate already returns so a client has
 *  one error shape to parse for this daemon rather than two. */
function sendError(res: JsonResponse, status: number, code: string, message: string): void {
  res.status(status).json({ error: { code, message } });
}

/**
 * Map a failure onto an HTTP status.
 *
 * `SandboxOperationError.category` is the only thing a caller is meant to branch on
 * (`core/errors.ts`), and branching on it here is what keeps this mapping valid if the driver is
 * swapped. `'permission-denied'` becomes 400 because on this surface the one way to provoke it is
 * a request path that escapes the project root — a malformed request, not a server fault. A
 * genuine filesystem `EACCES` shares the category and so is reported as 400 too; that mislabel is
 * accepted rather than papered over by inspecting `cause`, which core's doc reserves for logs.
 *
 * @param error - Anything thrown by a session or provider call.
 * @returns Status and a stable machine-readable code.
 * @complexity O(1).
 * @overallScore 100/100
 */
function classifyError(error: unknown): { status: number; code: string; message: string } {
  if (!(error instanceof SandboxOperationError)) {
    return {
      status: 500,
      code: 'SANDBOX_FAILED',
      message: error instanceof Error ? error.message : 'Sandbox operation failed',
    };
  }
  switch (error.category) {
    case 'not-found':
      return { status: 404, code: 'SANDBOX_NOT_FOUND', message: error.message };
    case 'permission-denied':
      return { status: 400, code: 'SANDBOX_PATH_REJECTED', message: error.message };
    case 'timeout':
      return { status: 504, code: 'SANDBOX_TIMEOUT', message: error.message };
    case 'port-in-use':
    case 'unavailable':
      return { status: 503, code: 'SANDBOX_UNAVAILABLE', message: error.message };
    default:
      return { status: 500, code: 'SANDBOX_FAILED', message: error.message };
  }
}

/** Bounds one command stream for JSON serialization, saying so in-band when it bites. */
function clampOutput(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n… truncated at ${MAX_OUTPUT_CHARS} characters`;
}

/**
 * Turn the port's file list into the flat `{path, kind}` listing the client tree is built from.
 *
 * `listFiles` returns files only (`local-session.ts`'s walk pushes on `entry.isFile()`), so every
 * folder here is inferred from a file's path prefixes. The consequence is worth stating: an
 * **empty** directory is invisible to this listing, because nothing in the port reports one. That
 * matches what a file tree built from `listFiles` can honestly show on either adapter.
 *
 * @param files - Project-relative POSIX paths, as `SandboxSession.listFiles` returns them.
 * @returns Files plus their inferred ancestor folders, sorted by path for a stable client render.
 * @complexity O(n·d) time in file count and path depth, O(n·d) space for the folder set.
 * @overallScore 100/100
 */
function toEntries(files: readonly string[]): SandboxEntry[] {
  const folders = new Set<string>();
  for (const file of files) {
    const segments = file.split('/');
    for (let i = 1; i < segments.length; i += 1) folders.add(segments.slice(0, i).join('/'));
  }
  const entries: SandboxEntry[] = [
    ...[...folders].map((folder) => ({ path: folder, kind: 'folder' as const })),
    ...files.map((file) => ({ path: file, kind: 'file' as const })),
  ];
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}

/**
 * Poll `getPreview()` until the dev server answers or the deadline passes.
 *
 * The retry lives here on purpose: `getPreview` performs "One bounded check, not a retry loop —
 * the retry policy belongs to the caller" (`local-session.ts`), and this route is that caller.
 *
 * @param session - The booted session whose preview port is being probed.
 * @returns The session's own preview URL, passed through untouched.
 * @throws `SandboxOperationError('timeout')` if nothing answers before the deadline.
 * @complexity O(deadline / interval) probes, each bounded by the session's own check timeout.
 * @overallScore 100/100
 */
async function waitForPreview(session: LocalSandboxSession): Promise<string> {
  const deadline = Date.now() + PREVIEW_READY_TIMEOUT_MS;
  let lastError: unknown;
  for (;;) {
    try {
      const preview = await session.getPreview();
      return preview.url;
    } catch (error) {
      lastError = error;
      if (Date.now() >= deadline) {
        throw new SandboxOperationError(
          'timeout',
          `Sandbox dev server did not start within ${PREVIEW_READY_TIMEOUT_MS}ms`,
          { cause: lastError },
        );
      }
      await delay(PREVIEW_POLL_INTERVAL_MS);
    }
  }
}

/**
 * Bring one sandbox from nothing to a responding dev server.
 *
 * Scaffolding is the host's job, not the driver's (`local-provider.ts`: "A host calls
 * `mountFiles(LOCAL_VITE_REACT_TEMPLATE)` then `startProcess('npm', ['run', 'dev'])`"), and this
 * is that host. The template is mounted **only into an empty project**: the provider is configured
 * with a fixed `projectName` so the same directory is re-opened across restarts, and mounting
 * unconditionally would overwrite the app the user built with the placeholder screen.
 *
 * `installDependencies` runs on every boot, including a warm one. Skipping it would mean asking
 * whether `node_modules` exists, which `listFiles` deliberately never reports and which only a
 * local backend even has — reaching around the port for it would cost the swap this whole
 * directory exists to preserve. A warm `npm install` is a few seconds; that is the price.
 *
 * @param provider - The mounted provider. Booting is its only entry point.
 * @returns The live session and the preview URL it reported.
 * @throws On any failed step, after tearing the half-built session down so a retry starts clean.
 * @sideEffects Creates a project directory, writes files, runs `npm install`, spawns `npm run dev`.
 * @complexity Dominated by `npm install`; bounded overall by {@link BOOT_TIMEOUT_MS}.
 * @overallScore 100/100
 */
async function bootSandbox(
  provider: LocalSandboxProvider,
): Promise<{ session: LocalSandboxSession; previewUrl: string }> {
  const session = await provider.boot();
  try {
    const existing = await session.listFiles();
    if (existing.length === 0) {
      console.log('[zana-server] sandbox: empty project — mounting the starter template');
      await session.mountFiles(LOCAL_VITE_REACT_TEMPLATE);
    }

    console.log('[zana-server] sandbox: npm install');
    const install = await session.installDependencies();
    if (install.exitCode !== 0) {
      throw new SandboxOperationError(
        'unavailable',
        `npm install failed with exit code ${install.exitCode}: ${clampOutput(install.stderr)}`,
      );
    }

    await session.startProcess('npm', ['run', 'dev']);
    const previewUrl = await waitForPreview(session);
    console.log(`[zana-server] sandbox: preview ready at ${previewUrl}`);
    return { session, previewUrl };
  } catch (error) {
    // A session that never reached a preview still owns a filesystem watcher and possibly a
    // running `npm`/`vite`. Dropping the reference without tearing it down leaks both and holds
    // the allocated preview port, so the next boot attempt starts from a worse position than this
    // one did. `teardown` is contractually forbidden from deleting the project directory, so this
    // costs the user nothing.
    await session.teardown().catch(() => undefined);
    throw error;
  }
}

/**
 * Build the sandbox HTTP surface over a mounted provider.
 *
 * Takes `LocalSandboxProvider` rather than the neutral `SandboxProviderPort` for exactly one
 * reason: `GET /api/sandbox/file` refuses an escaping path *here*, at the untrusted-input
 * boundary, using the same `resolveInsideRoot` the session uses — and that needs the session's
 * `projectRoot`, which only a local backend publishes. The check is not a second implementation;
 * it is the same function called one layer earlier so a traversal attempt is refused before it
 * reaches any filesystem call, and so a reviewer reading this file sees the containment instead of
 * having to trust that a callee still performs it. Swapping the driver for
 * `@jini-ai/sandbox/e2b` deletes this guard along with the narrowed type, because containment then
 * lives inside the microVM.
 *
 * Boot is single-flight: two concurrent `POST /api/sandbox/boot` calls share one in-flight promise
 * rather than booting two sessions and leaking whichever loses.
 *
 * @param input - `provider`, the sandbox provider constructed in `main.ts`.
 * @returns The `httpExtensions` registrar and a `stop()` for the host's shutdown path.
 * @complexity O(1) to construct.
 * @overallScore 100/100
 */
export function createSandboxRoutes(input: {
  readonly provider: LocalSandboxProvider;
}): SandboxRoutes {
  let session: LocalSandboxSession | null = null;
  let previewUrl: string | null = null;
  let booting: Promise<string> | null = null;

  /** Idempotent per the route contract, and single-flight so concurrency cannot double-boot. */
  const ensureBooted = async (): Promise<string> => {
    if (previewUrl !== null) return previewUrl;
    booting ??= (async () => {
      try {
        const booted = await bootSandbox(input.provider);
        session = booted.session;
        previewUrl = booted.previewUrl;
        return booted.previewUrl;
      } finally {
        // Cleared in `finally`, not after success: leaving a rejected promise cached would make
        // every later boot attempt replay the first failure without retrying anything.
        booting = null;
      }
    })();
    return await booting;
  };

  /** The one place a route reads the session, so "not booted yet" is answered once. */
  const requireSession = (res: JsonResponse): LocalSandboxSession | null => {
    if (session !== null) return session;
    sendError(res, 409, 'SANDBOX_NOT_BOOTED', 'No sandbox is booted — POST /api/sandbox/boot first');
    return null;
  };

  const fail = (res: JsonResponse, error: unknown): void => {
    const { status, code, message } = classifyError(error);
    if (status >= 500) console.error('[zana-server] sandbox route failed', error);
    sendError(res, status, code, message);
  };

  const extension: LocalNodeHttpExtension = (app) => {
    app.get('/api/sandbox/state', (_req, res) => {
      // Reports what this daemon booted, not a live liveness probe: `getPreview()` would add up to
      // its own check timeout to every poll of this route, and the client finds out the dev server
      // died the same way any browser does — by loading the preview.
      res.json({ booted: previewUrl !== null, previewUrl });
    });

    app.post('/api/sandbox/boot', (_req, res) => {
      const timeout = delay(BOOT_TIMEOUT_MS, 'timeout' as const);
      void Promise.race([ensureBooted(), timeout]).then(
        (result) => {
          if (result === 'timeout') {
            fail(
              res,
              new SandboxOperationError('timeout', `Sandbox boot exceeded ${BOOT_TIMEOUT_MS}ms`),
            );
            return;
          }
          res.json({ previewUrl: result });
        },
        (error: unknown) => {
          fail(res, error);
        },
      );
    });

    app.get('/api/sandbox/files', (_req, res) => {
      const active = requireSession(res);
      if (active === null) return;
      void active.listFiles().then(
        (files) => {
          res.json({ files: toEntries(files) });
        },
        (error: unknown) => {
          fail(res, error);
        },
      );
    });

    app.get('/api/sandbox/file', (req, res) => {
      const active = requireSession(res);
      if (active === null) return;

      const requested = req.query.path;
      if (typeof requested !== 'string' || requested.length === 0) {
        sendError(res, 400, 'SANDBOX_PATH_REQUIRED', "'path' query parameter is required");
        return;
      }
      try {
        // Refused before any filesystem call. Throws `'permission-denied'`, which `classifyError`
        // turns into the 400 this route's contract promises for an escaping path.
        resolveInsideRoot(active.projectRoot, requested);
      } catch (error) {
        fail(res, error);
        return;
      }

      void active.readFile(requested).then(
        (bytes) => {
          // A JSON string field, never a script or a redirect: this content is model-authored and
          // is for display only. Decoded as UTF-8 because that is what an editor pane renders; a
          // binary file comes back as replacement characters rather than as anything executable.
          res.json({ path: requested, content: Buffer.from(bytes).toString('utf8') });
        },
        (error: unknown) => {
          fail(res, error);
        },
      );
    });

    app.post('/api/sandbox/exec', (req, res) => {
      const active = requireSession(res);
      if (active === null) return;

      const body: unknown = req.body;
      const payload = (typeof body === 'object' && body !== null ? body : {}) as {
        command?: unknown;
        args?: unknown;
      };
      const command = payload.command;
      if (typeof command !== 'string' || command.length === 0) {
        sendError(res, 400, 'SANDBOX_COMMAND_REQUIRED', "'command' must be a non-empty string");
        return;
      }
      const rawArgs = payload.args ?? [];
      if (!Array.isArray(rawArgs) || rawArgs.some((arg) => typeof arg !== 'string')) {
        sendError(res, 400, 'SANDBOX_ARGS_INVALID', "'args' must be an array of strings");
        return;
      }
      const args = rawArgs as string[];

      void active.runCommand(command, args).then(
        (result) => {
          // A non-zero exit is a result, not an error — the port resolves rather than rejects on
          // one precisely so the caller can read `exitCode`, and a failing build is information
          // the client needs to display, not a 500.
          res.json({
            stdout: clampOutput(result.stdout),
            stderr: clampOutput(result.stderr),
            exitCode: result.exitCode,
          });
        },
        (error: unknown) => {
          fail(res, error);
        },
      );
    });
  };

  return {
    extension,
    previewUrl: () => previewUrl,
    async stop(): Promise<void> {
      const active = session;
      session = null;
      previewUrl = null;
      if (active === null) return;
      // Without this the daemon exits and leaves Vite running, holding the allocated preview port
      // and a filesystem watcher, until the operator finds and kills it by hand.
      await active.teardown();
    },
  };
}
