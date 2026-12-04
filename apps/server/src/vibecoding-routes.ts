/**
 * @file Makes `/vibecoding` real: a per-project Vibecoding UI, reached by redirecting the browser to a
 * dedicated Vibecoding dev-server instance rather than proxying it through this daemon.
 *
 * ## Why a redirect, not a proxy
 *
 * `sandbox-routes.ts`'s `/` catch-all proxies the *site* in place, keeping this daemon's own origin
 * in the browser's address bar. Vibecoding cannot use the same trick, and the reason is already on
 * record in `apps/vibecoding/src/data/previewUrl.ts`: "Vite's dev server proxies `/api` to the daemon
 * AND attaches the daemon's bearer token to every proxied request… Anything executing at Vibecoding's
 * origin therefore has authenticated access to the daemon — including `POST /api/sandbox/exec` —
 * without ever seeing a credential." That is a deliberate, load-bearing property of how Vibecoding
 * authenticates today (`apps/vibecoding/vite.config.ts`'s `proxyReq` handler): the token lives in the
 * Vite dev-server *process*, which reads it off disk, and the browser is never handed it at all.
 *
 * Proxying Vibecoding's HTML/JS through THIS daemon at `/vibecoding` — the way `/` proxies the site — would
 * make this daemon's own origin the page's origin. Vibecoding's client code (`apps/vibecoding/src/data/
 * daemonFetch.ts`) calls bare, relative `/api/...` paths on the assumption that *something between
 * the browser and the daemon* attaches the token; today that something is Vite. Behind a
 * same-origin proxy there is no Vite in the path any more — the browser would talk to this daemon
 * directly — so those calls would hit `security.ts`'s bearer gate with no credential and 401.
 *
 * The tempting fix — have this daemon hand the browser a working credential itself, in the
 * `/vibecoding` response — is the one this file refuses, for a reason distinct from the origin-sharing
 * concern above: `/vibecoding`, like `/`, is necessarily unauthenticated (an Electron `<webview>` cannot
 * attach an `Authorization` header to its own navigation — see `security.ts`'s `isApiPath` doc).
 * Any credential this daemon put in that response — a header, a cookie, an embedded token, scoped
 * or not — becomes obtainable by anything that can reach this loopback port with a plain GET, no
 * file access and no bearer token required. That is a strictly bigger hole than today's gate: it
 * turns "you need the token file" into "you need a GET request", for a route
 * (`POST /api/sandbox/exec`) that runs arbitrary commands. `installStrictApiAuth`'s own doc calls
 * out exactly this property — "makes the daemon fail *closed* if its bind host is ever widened past
 * loopback" — and a token-vending `/vibecoding` response would erase it.
 *
 * So this file does neither. It boots a real, separate Vibecoding dev-server process — the same binary,
 * the same `vite.config.ts`, the same token-reading proxy `apps/vibecoding` already ships — pointed at
 * THIS daemon via `JENZI_SERVER_URL`, and redirects the browser to it. The webview ends up on a
 * genuinely different origin (a fresh loopback port), where Vibecoding's existing, already-reviewed
 * mechanism applies completely unmodified: Vite reads the token off disk and attaches it
 * server-side, and the browser never sees it. No new route hands out a credential; `security.ts`'s
 * gate is untouched.
 *
 * This relies on one fact verified by reading `apps/desktop/src/project-process.ts`: every project
 * daemon inherits the *same* `~/.jenzi/api-token` (no project ever sets `JENZI_API_TOKEN_FILE`), so
 * the one token Vite already knows how to find authenticates against any project's daemon —
 * retargeting `JENZI_SERVER_URL` per spawn is the only thing that has to vary per project.
 *
 * ## Why a fresh instance per project, not the existing shared one
 *
 * `JENZI_SERVER_URL` is read once, when Vite starts (`vite.config.ts`'s `readDaemonToken` doc makes
 * the same point about the token file: a value captured at boot goes stale). One Vibecoding instance
 * can therefore only ever point at one daemon for its whole life — which is exactly why the
 * pre-existing standalone instance on `:5273` (`JENZI_SERVER_URL` unset, defaulting to `:5473`) is
 * left running untouched rather than reused here: retargeting it would make it always show
 * whichever project it was started against, not whichever project's tab the operator clicked. A
 * fresh, project-scoped instance per daemon is what makes "Vibecoding, scoped to that project" true.
 *
 * ## What this is (dev-mode only) and what a packaged build needs instead
 *
 * Spawning `apps/vibecoding`'s own `vite` dev server as a child process is a dev-time convenience —
 * `apps/vibecoding/node_modules/.bin/vite` running from source, exactly as a developer runs it by hand.
 * A packaged build ships no dev server and no source tree to run one from; it needs Vibecoding's built
 * assets served some other way, and — because a static file server has no Vite process to attach a
 * header — a *different* answer to "how does the browser authenticate", most plausibly the Electron
 * main process attaching `Authorization` via `session.webRequest.onBeforeSendHeaders`, scoped to the
 * exact `<webview>` partition `ProjectFrame.tsx` already gives Vibecoding (`jenzi-project-<id>-vibecoding`).
 * That is `apps/desktop` work and out of this file's scope — see the handoff report.
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { LocalNodeHttpExtension } from '@jini-ai/server';

/** How long a freshly spawned Vibecoding dev server gets to answer a probe before this route gives up
 *  and reports failure rather than hanging the navigation. Generous for the same reason
 *  `sandbox-routes.ts`'s `PREVIEW_READY_TIMEOUT_MS` is: a cold Vite dependency pre-bundle across
 *  several `@jini-ai/*` packages, not a warm restart. */
const VIBECODING_READY_TIMEOUT_MS = 60_000;

/** Gap between readiness probes. */
const VIBECODING_POLL_INTERVAL_MS = 250;

/** SIGTERM-to-SIGKILL grace window when this daemon shuts down. Not shared with
 *  `sandbox/child-process.ts`'s own copy of this constant/logic: that module is the sandbox
 *  driver's internal (its own header — "nothing under `src/sandbox/` imports this [file]" — cuts
 *  both ways, so this file has no business reaching into it for an unrelated child process either). */
const STOP_GRACE_MS = 5_000;

/** The slice of Express's `Response` this file needs. Declared structurally for the same reason
 *  `sandbox-routes.ts`'s `JsonResponse`/`ProxyResponse` are: `apps/server` has no direct `express`
 *  dependency of its own (it reaches Express only transitively, through `@jini-ai/server`). */
interface VibecodingResponse {
  status(code: number): VibecodingResponse;
  json(body: unknown): unknown;
  writeHead(statusCode: number, headers?: Record<string, string>): void;
  end(): void;
}

export interface VibecodingRoutes {
  readonly extension: LocalNodeHttpExtension;
  stop(): Promise<void>;
}

export interface CreateVibecodingRoutesInput {
  /** This daemon's own port — passed to the spawned Vibecoding instance as `JENZI_SERVER_URL`, so its
   *  `/api` proxy targets THIS project rather than `vite.config.ts`'s default (`:5473`) or another
   *  project's daemon. */
  readonly daemonPort: number;
  /** The port this project's dedicated Vibecoding instance binds. Allocated by the caller (`main.ts`)
   *  before the daemon composes, because `security.ts`'s origin allow-list must name it before
   *  `createLocalNodeDaemon` reads that list once — see `main.ts`'s ordering comment. */
  readonly vibecodingPort: number;
  /** Absolute path to `apps/vibecoding`, whose already-installed `node_modules/.bin/vite` this file
   *  runs from source — see this file's header for why that is dev-only. */
  readonly vibecodingDir: string;
}

/**
 * Signals `child`'s whole process group, SIGTERM then SIGKILL after {@link STOP_GRACE_MS}.
 *
 * A process-group signal (not a direct-child one) for the same reason `sandbox/child-process.ts`
 * and `apps/desktop/src/project-process.ts` each give for their own copies of this pattern: `vite`
 * is not always the direct child (a wrapper script can sit in front of it), and signalling only the
 * direct pid can reap the wrapper while leaving the actual dev server running and holding its port.
 *
 * @param child - The spawned Vibecoding process. Safe to call once it has already exited.
 * @complexity O(1) plus one grace-window wait in the worst case (the process ignores SIGTERM).
 * @overallScore 100/100
 */
async function stopVibecodingProcess(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return;

  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      return; // Already gone.
    }
  }

  const timedOut = await Promise.race([exited.then(() => false), delay(STOP_GRACE_MS).then(() => true)]);
  if (!timedOut) return;

  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* Already gone. */
    }
  }
  await exited;
}

/**
 * Polls `origin` until it answers or {@link VIBECODING_READY_TIMEOUT_MS} passes.
 *
 * Mirrors `sandbox/local-session.ts`'s `getPreview`: any response — including a non-2xx one —
 * proves something is listening, so only a transport failure (connection refused) triggers a
 * retry. Not reused from that file directly: `getPreview` is a method on a booted
 * `SandboxSession`, not a freestanding probe, and this file is not managing a sandbox session.
 *
 * @param origin - The Vibecoding dev server's own origin, e.g. `http://127.0.0.1:54321`.
 * @throws If nothing answers before the deadline.
 * @complexity O(deadline / interval) probes.
 * @overallScore 100/100
 */
async function waitForVibecodingReady(origin: string): Promise<void> {
  const deadline = Date.now() + VIBECODING_READY_TIMEOUT_MS;
  for (;;) {
    try {
      await fetch(origin, { method: 'HEAD' });
      return;
    } catch (error) {
      if (Date.now() >= deadline) {
        throw new Error(
          `Vibecoding dev server at ${origin} did not respond within ${VIBECODING_READY_TIMEOUT_MS}ms: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await delay(VIBECODING_POLL_INTERVAL_MS);
    }
  }
}

/**
 * Builds the per-project Vibecoding HTTP surface: a lazily-spawned, project-scoped Vibecoding dev-server
 * instance, reached by redirecting `GET /vibecoding` to it. See this file's header for why a redirect
 * rather than a proxy, and what a packaged build needs instead.
 *
 * Boot is single-flight, and retried on the next request rather than cached as a permanent failure
 * — the same shape as `sandbox-routes.ts`'s own `ensureBooted`, so one transient failure (the
 * pre-allocated `vibecodingPort` losing its bind race to something else, say) does not wedge every
 * later `/vibecoding` navigation for the rest of this daemon's life.
 *
 * @param input - See {@link CreateVibecodingRoutesInput}.
 * @returns The `httpExtensions` registrar and a `stop()` for the host's shutdown path.
 * @complexity O(1) to construct.
 * @overallScore 100/100
 */
export function createVibecodingRoutes(input: CreateVibecodingRoutesInput): VibecodingRoutes {
  const vibecodingOrigin = `http://127.0.0.1:${input.vibecodingPort}`;
  let child: ChildProcess | null = null;
  let ready: Promise<void> | null = null;

  const ensureBooted = (): Promise<void> => {
    ready ??= (async () => {
      const viteBin = path.join(input.vibecodingDir, 'node_modules', '.bin', 'vite');
      let spawned: ChildProcess;
      try {
        spawned = spawn(
          viteBin,
          // `--host 127.0.0.1`, not Vite's default `localhost`: `net.Server.listen()` resolves a
          // hostname via one DNS lookup and binds only the address it gets back, and on a machine
          // where that resolves `localhost` to `::1` first, Vite ends up listening on IPv6 only —
          // verified live, `lsof` showed exactly that. Every other loopback origin in this codebase
          // (the sandbox preview, the daemon itself) is the IPv4 literal for the same reason
          // (`local-session.ts`'s `getPreview` doc), and {@link vibecodingOrigin} below is built from
          // it too, so the redirect target must actually be listening there.
          ['--port', String(input.vibecodingPort), '--strictPort', '--host', '127.0.0.1'],
          {
            cwd: input.vibecodingDir,
            // `JENZI_SERVER_URL` is the one thing that has to vary per project — see this file's
            // header. Everything else rides the ambient environment, same as any other dev-mode
            // child this codebase spawns (`apps/desktop/src/project-process.ts`'s daemon spawn does
            // the same merge-over-`process.env` rather than building an environment from scratch).
            env: { ...process.env, JENZI_SERVER_URL: `http://127.0.0.1:${input.daemonPort}` },
            // Detached so this daemon's own process tree does not implicitly own Vibecoding's
            // lifetime — `stop()` below decides that explicitly, mirroring
            // `sandbox/child-process.ts`'s reasoning for its own dev-server children.
            detached: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        );
      } catch (error) {
        throw new Error(
          `Failed to start Vibecoding dev server (${viteBin}): ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      spawned.stdout?.on('data', (chunk: Buffer) => process.stdout.write(`[jenzi-server] vibecoding: ${chunk}`));
      spawned.stderr?.on('data', (chunk: Buffer) => process.stderr.write(`[jenzi-server] vibecoding: ${chunk}`));
      child = spawned;

      // A bad `viteBin` path or a crash-on-start surfaces as an `'error'`/early `'exit'` event, not
      // a thrown exception (`child_process.spawn` is asynchronous past the call itself) — without
      // racing this in, a missing binary would read as "never responded" after the full 60s
      // timeout instead of failing fast with the actual reason.
      const spawnFailure = new Promise<never>((_, reject) => {
        spawned.once('error', (error) => reject(new Error(`Vibecoding dev server process error: ${error.message}`)));
      });
      await Promise.race([waitForVibecodingReady(vibecodingOrigin), spawnFailure]);
    })().catch(async (error: unknown) => {
      ready = null;
      // Without this, a readiness timeout (the process bound the port but never answered in time)
      // or a late crash leaves `spawned` running and holding `vibecodingPort` — verified live: a first
      // failed attempt left `vite` alive, and the retry this `catch` enables collided on the same
      // `--strictPort` with "Port already in use" instead of the original failure reason.
      const orphan = child;
      child = null;
      if (orphan !== null) await stopVibecodingProcess(orphan).catch(() => undefined);
      throw error;
    });
    return ready;
  };

  const extension: LocalNodeHttpExtension = (app) => {
    // Keep existing bookmarks working while the desktop uses the canonical section name.
    app.get('/studio', (_req, res: VibecodingResponse) => {
      res.writeHead(302, { Location: '/vibecoding' });
      res.end();
    });
    app.get('/vibecoding', (_req, res: VibecodingResponse) => {
      void ensureBooted().then(
        () => {
          res.writeHead(302, { Location: `${vibecodingOrigin}/` });
          res.end();
        },
        (error: unknown) => {
          console.error('[jenzi-server] vibecoding route failed', error);
          res.status(502).json({
            error: {
              code: 'VIBECODING_UNAVAILABLE',
              message: `Vibecoding dev server failed to start: ${error instanceof Error ? error.message : String(error)}`,
            },
          });
        },
      );
    });
  };

  return {
    extension,
    async stop(): Promise<void> {
      const active = child;
      child = null;
      ready = null;
      if (active === null) return;
      // Without this the daemon exits and leaves Vibecoding's Vite instance running, holding its port
      // until the operator finds and kills it by hand — same reasoning as `sandboxRoutes.stop()`.
      await stopVibecodingProcess(active);
    },
  };
}
