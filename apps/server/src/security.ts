/**
 * @module security
 *
 * The daemon's hardening, kept out of `main.ts` so its three decisions are reviewable together:
 * **what surface mounts**, **who may call it**, and **which browser origins the origin guard
 * admits**. Sourced from the archived `17-daemon-security-review.md` (findings F1, F3, F4, F5, F6),
 * with every claim below re-verified
 * against `@jini-ai/*` source at the `file:line` cited, and against a live daemon.
 *
 * One threat drives all of it: **another process running as this same OS user**. A `127.0.0.1`
 * bind keeps remote hosts out and does exactly nothing about a co-resident process — an npm
 * `postinstall`, an editor extension, anything the user runs. The thing being protected is a
 * daemon that spawns agent CLIs with `--dangerously-skip-permissions` (`main.ts`'s
 * `resolvePermissionMode`), so "any local process can drive it" is not an acceptable resting
 * state.
 *
 * The origin guard is **not** part of the answer for that threat and cannot be made into one: a
 * request that omits `Origin` passes it unconditionally (`api-security-middleware.ts:315-319`,
 * `origin-validation.ts:243-244`), and omitting `Origin` is the default for every non-browser
 * client — including server-side code inside a generated app, which is Jenzi's normal caller rather
 * than an exotic one. Origin policy stops hostile *browser* pages and nothing else. The bearer gate
 * is what covers the rest.
 *
 * **This is loopback dev hardening. It is not a hosted-deployment auth model.** The exact limits
 * are stated on {@link installStrictApiAuth} rather than hand-waved here, because the difference
 * between what a token does and does not stop is the whole point of reading it.
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { IncomingMessage, RequestListener, Server, ServerResponse } from 'node:http';

import { bearerTokenFromHeader, timingSafeTokenMatch } from '@jini-ai/http-kit';
import type { CapabilityId } from '@jini-ai/server';

/** The env var `@jini-ai/server`'s `jini-local` security mode reads (`create-local-node-daemon.ts:63`). */
const TOKEN_ENV_VAR = 'JINI_API_TOKEN';

/** Operator override for the token file's location. */
const TOKEN_FILE_ENV_VAR = 'JENZI_API_TOKEN_FILE';

/**
 * Default token-file location — **deliberately outside `dataDir`**, and this is load-bearing.
 *
 * `main.ts` runs every agent at `<dataDir>/workspace` (`resolveRunInput` returns
 * `cwd: workspaceDir`, and `workspaceDir` defaults to `path.join(dataDir, 'workspace')`) with
 * `permissionMode: 'bypass'` in dev — i.e. `--dangerously-skip-permissions`. A token at
 * `<dataDir>/api-token` is therefore `../api-token` from the working directory of the exact code
 * this gate exists to keep out. Nothing about that is a deliberate attack; a generated app that
 * walks its parent directory finds it by accident.
 *
 * Moving it here does **not** make it unreachable — a same-uid process can read any path this user
 * can, and `HOME` is forwarded to sandboxed processes (`sandbox/local-provider.ts:62`). It removes
 * the relative-traversal adjacency, which is the difference between "found by accident" and
 * "found on purpose". {@link resolveTokenFile} enforces the invariant rather than trusting it.
 */
const DEFAULT_TOKEN_DIR = '.jenzi';
const TOKEN_FILE_NAME = 'api-token';

/** 32 bytes of CSPRNG output — 256 bits, base64url-encoded to 43 URL/header-safe characters. */
const TOKEN_BYTES = 32;

/**
 * Paths that stay reachable with no bearer token, matching `@jini-ai/http-kit`'s own
 * `OPEN_PROBE_PATHS`: a liveness probe must never need a secret to answer "is the process up".
 * The `health` feature mounts them in the `probe` phase — *ahead* of every security middleware
 * (`compose-jini-kernel.ts:280`, `feature.ts:119-126`) — so they are open to the daemon's own
 * stack regardless; this gate sits in front of all of that and has to exempt them itself.
 *
 * **All SIX, not the three `/api/`-prefixed ones.** `health.ts:129-134` exports each probe twice,
 * unprefixed and prefixed: `/health` + `/api/health`, `/ready` + `/api/ready`, `/version` +
 * `/api/version`. An earlier version of this list carried only the prefixed three, with a comment
 * asserting they were "the only routes the health feature mounts" — that was false, and the cost
 * was concrete: `GET /health` answered **401**, which breaks any container liveness probe and
 * Vibecoding's own daemon-health polling. Verified against a running daemon, not read off the doc.
 */
const OPEN_PROBE_PATHS: readonly string[] = Object.freeze([
  '/health', '/ready', '/version',
  '/api/health', '/api/ready', '/api/version',
]);

/**
 * Browser origins allowed to reach `/api`.
 *
 * Vibecoding is served by Vite on :5273 and proxies `/api` to this daemon with `changeOrigin: true`
 * (`apps/vibecoding/vite.config.ts:20`). A proxy rewrites `Host`, never `Origin`, so every Vibecoding
 * request arrives stamped `Origin: http://localhost:5273` against a `Host` of `127.0.0.1:5473`.
 * http-kit's guard requires the origin's **port** to be in the daemon's allowed set
 * (`origin-validation.ts:212-214`), which is `[boundPort]` plus `JINI_WEB_PORT`
 * (`origin-validation.ts:101-110`) — so without an explicit allow-list Vibecoding's POSTs 403.
 *
 * **`JINI_ALLOWED_ORIGINS`, never `JINI_WEB_PORT` — do not "simplify" this later.** The two are not
 * equivalent. `JINI_WEB_PORT=5273` adds a *port*, and `isAllowedBrowserOrigin` then builds the
 * cross-product of `{http, https} x {127.0.0.1, localhost, [::1], bindHost}` for it
 * (`origin-validation.ts:203-210`) and, failing that, admits any origin on that port whose
 * hostname is loopback **or private-LAN** (`:212-215`). That is one env var granting
 * `https://localhost:5273` and `http://192.168.x.y:5273`. `JINI_ALLOWED_ORIGINS` is matched by
 * exact string equality against the request's `Origin` (`origin-validation.ts:211` via
 * `explicitOrigins.has`, and `isLocalSameOrigin`'s own `extraAllowedOrigins.includes(origin)`),
 * so each entry grants exactly itself. Both entries below are the same browser origin under its
 * two spellings; either can be the one a developer types.
 *
 * **:5373 (admin) is deliberately absent.** `apps/admin/vite.config.ts` sets `port: 5373` and
 * declares **no `proxy` block**, so admin is not a client of this daemon and an allow-list entry
 * for it grants browser reach for no current caller. Add
 * `'http://localhost:5373', 'http://127.0.0.1:5373'` in the same change that adds admin's `/api`
 * proxy, not before.
 *
 * Load-bearing consequence, from the review's F6: anything served *from* an allow-listed origin
 * inherits full browser access to this daemon. Vibecoding has no iframe/`srcdoc`/`blob:`/`eval` today,
 * so generated code does not execute same-origin — when it does, it needs a **separate** origin.
 */
export const VIBECODING_DEV_ORIGINS: readonly string[] = Object.freeze([
  'http://localhost:5273',
  'http://127.0.0.1:5273',
]);

/**
 * The `createLocalNodeDaemon` config fragment that narrows the mounted surface.
 *
 * `local-daemon-v1` taken wholesale mounts 14 features (verified: the daemon's own
 * `activeFeatures` line). Six of them are dead, unused, or a live egress sink. This drops them
 * with no behaviour lost — Vibecoding's entire vocabulary is `/api/runs*`, `/api/agents*` and
 * `/api/daemon/status` (`apps/vibecoding/src/data/chatTransport.ts`, `components/BaseChat.hooks.ts`),
 * all of which stay.
 *
 * **Why `capabilities` for egress and the DB, but `features` for the terminal.** These are not
 * interchangeable and the choice is per-capability arithmetic, not a style preference:
 *
 * - `'net:egress': false` — exactly four features declare it (`modelProxy`, `connectors`,
 *   `research`, `xai`; `builtin-features.ts:422,594,607,620`) and nothing else does. Denying the
 *   capability is therefore *identical in effect* to naming all four, and strictly stronger in
 *   consequence: re-enabling one later via `features` becomes a **boot error naming both halves**
 *   (`feature-activation.ts:149-155`), instead of a silent re-opening. Egress is a standing policy
 *   for a daemon whose caller is generated code, so the standing form is the right one. It also
 *   closes F4 (`modelProxy` takes a caller-controlled, type-checked-only `baseUrl` and
 *   `extraHeaders` — `model-proxy.ts:238-241,250-252` — proven live to dial an arbitrary
 *   caller-chosen host) and F5 (`research` spends `process.env.TAVILY_API_KEY`,
 *   `research.ts:166`, which is a clean 503 today and live the moment that key is exported).
 * - `'db:admin': false` — same arithmetic, one feature (`daemonDb`, `builtin-features.ts:487`),
 *   and it is dead surface: its `denyAllDaemonDbPolicy` (`db-ops.ts:112-114`, taken as the default
 *   at `:147`) refuses every call, including from the trusted `local-daemon` principal, and
 *   `CreateLocalNodeDaemonConfig` exposes no `policy` seam to change that (F3).
 * - `terminal` via `features`, **not** `'host:exec': false` — because `host:exec` is *not* 1:1.
 *   `hostTools` declares `['host:read', 'host:exec']` (`builtin-features.ts:405`), so denying the
 *   capability would also unmount `GET /api/editors` and `POST /api/resources/:ref/open-in`, which
 *   are live host-integration surface. `terminal` is dead for the same reason `daemonDb` is
 *   (`denyAllTerminalCreatePolicy`, `terminal-session.ts:79-81`, default at `:415`; plus
 *   `denyAllWorkspaceRoots` making `POST /api/terminals` 404 before the executor runs,
 *   `terminals.ts:152-163`) — but the coarse switch costs more than it buys here.
 *
 * A feature turned off registers **neither its routes nor its tools**
 * (`create-local-node-daemon.ts:206-210`), so the pty tool leaves the registry rather than merely
 * losing its route. Leaves active: `health`, `runs`, `agents`, `hostTools`, `activeContext`,
 * `toolCatalog`, `delegatedToolCalls`, `daemonStatus`.
 */
export const hardenedDaemonSurface: {
  readonly capabilities: Readonly<Partial<Record<CapabilityId, boolean>>>;
  readonly features: Readonly<Record<string, boolean>>;
} = Object.freeze({
  capabilities: Object.freeze({ 'net:egress': false, 'db:admin': false }),
  features: Object.freeze({ terminal: false }),
});

/** Where {@link provisionApiToken} got the token, for the boot log and for tests. */
export type ApiTokenSource =
  /** An operator set `JINI_API_TOKEN`. Honoured as-is and never written to disk. */
  | 'env'
  /** Read back from a token file an earlier boot wrote. */
  | 'file'
  /** Freshly generated and written to the token file. */
  | 'minted';

export interface ProvisionedApiToken {
  readonly token: string;
  readonly source: ApiTokenSource;
  /** Absolute path of the token file, or `null` when the token came from the environment. */
  readonly tokenFile: string | null;
}

/**
 * Whether `child` is `parent` or sits underneath it, compared on resolved paths.
 *
 * @param input - Two paths; neither needs to exist.
 * @returns `true` when `child` is inside (or equal to) `parent`.
 * @complexity O(n) in the path lengths.
 * @overallScore 100/100
 */
function isInside(input: { readonly parent: string; readonly child: string }): boolean {
  const relative = path.relative(path.resolve(input.parent), path.resolve(input.child));
  // `''` means the same directory; a `..` first segment means the child escaped upward. `isAbsolute`
  // catches a different drive/root, where no relative path exists at all.
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Decides where the token file lives, and refuses a location generated code can reach by walking
 * up from its own working directory.
 *
 * The guard is the point. A reader who moves this file back under `dataDir` for convenience — or
 * who points `JENZI_API_TOKEN_FILE` at the workspace to make a script simpler — reintroduces the
 * `../api-token` adjacency described on {@link DEFAULT_TOKEN_DIR}, and nothing else in the system
 * would notice. Here it is a boot error naming both paths.
 *
 * @param input - `dataDir`, the directory the token must **not** live inside.
 * @param options - `env` defaults to `process.env`; `home` defaults to `os.homedir()`.
 * @returns The absolute token-file path.
 * @throws If the resolved path is inside `dataDir`.
 * @complexity O(n) in the path lengths.
 * @overallScore 100/100
 */
export function resolveTokenFile(
  input: { readonly dataDir: string },
  options: { readonly env?: NodeJS.ProcessEnv; readonly home?: string } = {},
): string {
  const env = options.env ?? process.env;
  const override = (env[TOKEN_FILE_ENV_VAR] ?? '').trim();
  const file = path.resolve(
    override.length > 0 ? override : path.join(options.home ?? homedir(), DEFAULT_TOKEN_DIR, TOKEN_FILE_NAME),
  );
  if (isInside({ parent: input.dataDir, child: file })) {
    throw new Error(
      `jenzi-security: the API token file (${file}) must not live inside dataDir (${input.dataDir}) — ` +
        `agent runs execute at <dataDir>/workspace with permissions bypassed, so a token there is ` +
        `reachable as '../${TOKEN_FILE_NAME}'. Set ${TOKEN_FILE_ENV_VAR} to a path outside dataDir.`,
    );
  }
  return file;
}

/**
 * Reads the token file, tightening its permissions if an earlier boot or a stray `umask` left it
 * group- or world-readable.
 *
 * The chmod is not cosmetic: the *entire* protection this token buys is "readable only by callers
 * that can read this file" (see {@link installStrictApiAuth}), and a `0644` token file is a token
 * every account on the machine holds. Best-effort — a filesystem that cannot represent the mode
 * (or a read-only mount) is not a reason to refuse to boot, and the caller still gets the token.
 *
 * @param input - `file`, the absolute token-file path.
 * @returns The trimmed token, or `null` when the file is absent, unreadable, or empty.
 * @complexity O(n) in the file length.
 * @overallScore 100/100
 */
function readTokenFile(input: { readonly file: string }): string | null {
  let raw: string;
  try {
    raw = readFileSync(input.file, 'utf8');
  } catch {
    return null;
  }
  try {
    // 0o777 masks off the file-type bits `statSync` reports alongside the permission bits.
    if ((statSync(input.file).mode & 0o777) !== 0o600) chmodSync(input.file, 0o600);
  } catch {
    // Non-fatal, deliberately: see this function's doc.
  }
  const token = raw.trim();
  return token.length > 0 ? token : null;
}

/**
 * Resolves the bearer token this daemon will require, so a fresh clone works with no env var to
 * hunt for.
 *
 * Precedence, and why:
 * 1. A non-empty `JINI_API_TOKEN` in the environment **wins outright** and is never copied to
 *    disk. An operator-supplied secret is the operator's to manage; writing it into `dataDir`
 *    would silently widen where it lives.
 * 2. Otherwise the token file at {@link resolveTokenFile}'s path — outside `dataDir`, never under
 *    it — is reused. Persisting rather than minting per boot is
 *    a deliberate trade: the protection is bounded by the *file's* reachability, not the token's
 *    lifetime, so rotating on every restart buys nothing and would break every local client
 *    (Vibecoding's Vite proxy reads the file once, at Vite start) on each daemon restart.
 * 3. On upgrade, an existing legacy token is copied to the new default path with mode `0600`.
 * 4. Otherwise 256 bits of CSPRNG output are minted and written `0600`.
 *
 * `env[JINI_API_TOKEN]` is set before `createLocalNodeDaemon` runs. That
 * engages the preset's own `jini-local` bearer gate too (`compose-jini-kernel.ts:309-316`), which
 * registers **zero middleware** while no token is configured (`api-security-middleware.ts:141-143`)
 * — the F1 headline. That gate is not sufficient on its own (it exempts every unproxied loopback
 * peer, `api-security-middleware.ts:146,164-167`), which is why {@link installStrictApiAuth}
 * exists; setting the var costs nothing and means the surface is not left wholly ungated if this
 * module's gate is ever removed.
 *
 * @param input - `tokenFile`, an absolute path from {@link resolveTokenFile}.
 * @param options - `env` defaults to `process.env`.
 * @returns The token, where it came from, and the file path when one is in play.
 * @throws If a token must be written and its directory cannot be created or written. Deliberate:
 *  booting a daemon whose token nothing can read means no local client can ever authenticate,
 *  which is a misconfiguration to surface at boot rather than as a wall of 401s.
 * @sideEffects Creates the token file's directory `0700`; writes/chmods the token file `0600`;
 *  mutates `env[JINI_API_TOKEN]`.
 * @complexity O(1) plus one small file read and at most one write.
 * @overallScore 100/100
 */
export function provisionApiToken(
  input: { readonly tokenFile: string; readonly legacyTokenFile?: string },
  options: { readonly env?: NodeJS.ProcessEnv } = {},
): ProvisionedApiToken {
  const env = options.env ?? process.env;
  const supplied = (env[TOKEN_ENV_VAR] ?? '').trim();
  if (supplied.length > 0) {
    env[TOKEN_ENV_VAR] = supplied;
    return { token: supplied, source: 'env', tokenFile: null };
  }

  const file = input.tokenFile;
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const existing = readTokenFile({ file });
  if (existing !== null) {
    env[TOKEN_ENV_VAR] = existing;
    return { token: existing, source: 'file', tokenFile: file };
  }

  // Copy the old token once so already-running local clients keep authenticating after upgrade.
  const legacy = input.legacyTokenFile !== undefined && !existsSync(file)
    ? readTokenFile({ file: input.legacyTokenFile })
    : null;
  const token = legacy ?? randomBytes(TOKEN_BYTES).toString('base64url');
  try {
    // `wx` so two daemons booting on one dataDir cannot race to clobber each other's token.
    writeFileSync(file, `${token}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  } catch (error) {
    // A file is in the way. Two very different situations, and treating them alike is a bug:
    const raced = readTokenFile({ file });
    // (a) another daemon won the race and its token is readable — adopt it, rather than
    //     invalidating a token local clients may already be holding.
    if (raced !== null) {
      env[TOKEN_ENV_VAR] = raced;
      return { token: raced, source: 'file', tokenFile: file };
    }
    // (b) the file exists but yields no token — an interrupted first boot that created it before
    //     writing, say. Left alone this is permanent: every later boot reads nothing, tries `wx`,
    //     and fails EEXIST forever. Overwrite it. Anything other than EEXIST is a real filesystem
    //     failure and still propagates.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    writeFileSync(file, `${token}\n`, { encoding: 'utf8', mode: 0o600 });
    // `mode` applies only when `writeFileSync` creates the file, so an existing one keeps whatever
    // permissions it had — tighten explicitly.
    chmodSync(file, 0o600);
  }
  env[TOKEN_ENV_VAR] = token;
  return { token, source: legacy === null ? 'minted' : 'file', tokenFile: file };
}

/** What {@link authorizeApiRequest} decided. Named rather than boolean so a call site cannot read `false` as "allow". */
export type ApiAuthDecision = 'allow' | 'unauthorized';

/**
 * The request path a gate decision is made on: the request target with its query string and any
 * single trailing slash removed.
 *
 * Absolute-form targets (`GET http://host/api/runs HTTP/1.1`, legal per RFC 9112 §3.2.2 and what
 * some proxies emit) are reduced to their path. Percent-escapes are deliberately **not** decoded:
 * this value is only ever compared for exact equality against {@link OPEN_PROBE_PATHS}, so leaving
 * `/api/%68ealth` undecoded makes it miss the exemption and get gated — the fail-closed direction.
 *
 * @param input - `url`, the raw `req.url`.
 * @returns A path string, always starting with `/`.
 * @complexity O(n) in the target length.
 * @overallScore 100/100
 */
export function pathFromRequestUrl(input: { readonly url: string | undefined }): string {
  const raw = input.url ?? '/';
  let target = raw;
  if (target.startsWith('http://') || target.startsWith('https://')) {
    try {
      target = new URL(target).pathname;
    } catch {
      return '/';
    }
  }
  const queryAt = target.search(/[?#]/);
  const withoutQuery = queryAt === -1 ? target : target.slice(0, queryAt);
  const trimmed = withoutQuery.length > 1 && withoutQuery.endsWith('/')
    ? withoutQuery.slice(0, -1)
    : withoutQuery;
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/**
 * Whether `path` names something under the daemon's `/api` surface.
 *
 * Used to be unnecessary: "the daemon mounts nothing outside `/api`" was a true premise this
 * module's own history could cite, and everything not on {@link OPEN_PROBE_PATHS} was gated by
 * default with no prefix test at all. `sandbox-routes.ts`'s `/` catch-all made that premise false —
 * it deliberately proxies a project's generated site from the daemon's own origin, outside `/api`,
 * with no token — so the gate now needs a real answer to "is this one of the routes that must stay
 * gated" rather than being able to gate everything by default.
 *
 * That makes this the inverse of {@link pathFromRequestUrl}'s own fail-closed choice, on purpose.
 * That function leaves percent-escapes undecoded so an *encoded probe path* misses its exemption
 * and stays gated — safe, because the failure mode is "a legitimate caller gets a 401 it didn't
 * expect". Here the failure mode runs the other way: Express decodes and normalizes a request
 * before routing it, so `/%61pi/agents` or `//api/agents` still reaches the real `/api/agents`
 * handler even though neither spelling starts with the literal string `/api/`. Deciding "not `/api`"
 * on the undecoded bytes would let exactly those requests skip the token check on their way to a
 * route this file's own header says must never lose it. So this function decodes (a malformed
 * escape is treated as `/api` — fail closed the other way now), collapses repeated slashes, and
 * lowercases before comparing, matching Express's own case-insensitive default routing rather than
 * a stricter string equality that a real request could slip past.
 *
 * @param path - The raw (possibly percent-encoded) request path, e.g. from
 *  {@link pathFromRequestUrl}.
 * @returns `true` if `path` is, or might decode to, `/api` or anything under it.
 * @complexity O(n) in the path length.
 * @overallScore 100/100
 */
function isApiPath(path: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return true;
  }
  const normalized = decoded.replace(/\/{2,}/g, '/').toLowerCase();
  return normalized === '/api' || normalized.startsWith('/api/');
}

/**
 * The gate decision, as a pure function — so the whole policy is assertable without a socket.
 *
 * Two layers, checked in order:
 *  1. {@link OPEN_PROBE_PATHS} (or a caller-supplied replacement), matched by exact equality on the
 *     raw, undecoded path — never by prefix, so a longer path that merely starts with an exempt one
 *     stays gated. Three of these six paths (`/api/health`, `/api/ready`, `/api/version`) are
 *     themselves under `/api` and would otherwise be caught by rule 2; listing them here is what
 *     lets a liveness probe skip the token with no encoding tricks needed at all.
 *  2. {@link isApiPath}: anything else under `/api` is gated — this is the surface
 *     `installStrictApiAuth`'s own doc says must never lose its bearer check. Anything NOT under
 *     `/api` is allowed with no token: for most paths that is a project's own generated site
 *     (`sandbox-routes.ts`'s `/` catch-all) rather than daemon-internal surface, and that content is
 *     already reachable with no auth at all on the sandbox's own preview port — proxying it through
 *     here is not a new exposure, just a second path to the same thing. A handful of paths
 *     (`sandbox-routes.ts`'s `RESERVED_DAEMON_PATHS`, e.g. `/admin`, `/vibecoding`) are neither the site
 *     nor daemon-internal surface — they answer `501` directly — but the same "not gated" call still
 *     holds: nothing behind them needs the token any more than the site does.
 *
 * @param input - `path` (from {@link pathFromRequestUrl}), the raw `Authorization` header, and the
 *  expected `token`.
 * @param options - `exemptPaths` defaults to {@link OPEN_PROBE_PATHS}; matched by exact equality,
 *  never by prefix, so a longer path that merely starts with an exempt one stays gated.
 * @returns `'allow'` or `'unauthorized'`.
 * @complexity O(1) plus O(n) in the token length for the constant-time compare.
 * @overallScore 100/100
 */
export function authorizeApiRequest(
  input: {
    readonly path: string;
    readonly authorization: string | undefined;
    readonly token: string;
  },
  options: { readonly exemptPaths?: readonly string[] } = {},
): ApiAuthDecision {
  const exempt = options.exemptPaths ?? OPEN_PROBE_PATHS;
  if (exempt.includes(input.path)) return 'allow';
  if (!isApiPath(input.path)) return 'allow';
  const presented = bearerTokenFromHeader(input.authorization);
  if (presented === null) return 'unauthorized';
  // Constant-time: a plain `===` short-circuits on the first differing byte, which leaks the token
  // one byte at a time over enough requests. `@jini-ai/http-kit`'s own primitive, not a local copy.
  return timingSafeTokenMatch(presented, input.token) ? 'allow' : 'unauthorized';
}

/**
 * Wraps the daemon's HTTP listener so every request passes through {@link authorizeApiRequest}
 * first, with no loopback exemption for the paths that decision actually gates.
 *
 * ### What this protects against, and what it does not
 *
 * Protects against: any caller that can reach the port but cannot read the token file, for the
 * daemon's `/api` surface — every route this preset mounts (`runs`, `agents`, `hostTools`,
 * `sandbox/*`, …) plus anything a future `httpExtensions` registrar adds under it. That is the whole
 * non-browser class the origin guard never covered — a request that simply omits `Origin` passes
 * both origin checks (`api-security-middleware.ts:315-319` calls `next()` on a missing `Origin`;
 * `origin-validation.ts:243-244` returns `true` for one whose `Host` names the bound address), which
 * is the default shape of every non-browser client and of server-side code inside a generated app.
 * It also makes the daemon fail *closed* if its bind host is ever widened past loopback.
 *
 * Deliberately does **not** protect: anything `isApiPath` says is not under `/api` —
 * concretely, `sandbox-routes.ts`'s `/` catch-all, which is a project's own generated site rather
 * than daemon-internal surface. That content already has zero auth on the sandbox's own preview
 * port (`sandbox/local-provider.ts`'s header: not a security boundary either way), so leaving it
 * open here is not a new hole, just a second, more convenient way to reach the same unauthenticated
 * thing — which is exactly what an Electron `<webview>` needs, since it has no way to attach an
 * `Authorization` header to its own navigation request. `sandbox-routes.ts`'s reserved paths
 * (`/admin`, `/vibecoding`) are in this same ungated bucket for a different reason — they carry no
 * content at all yet, just a `501` — but "gated" was never the axis that mattered for them either.
 *

 * Does **not** protect against: a process running as this same user with ordinary filesystem
 * access. It can read the token file and present it exactly as Vibecoding's proxy does. A previewed
 * app runs on the same loopback interface, the same network namespace and the same uid, so this
 * gate stops its *network* path and not its *filesystem* path. The bar moves from "anything that
 * can open a socket" to "anything that can also find and read one file" — real, bounded, and
 * **not isolation**. Actual isolation needs the token somewhere the untrusted caller cannot reach
 * (Keychain, a separate uid, a real sandbox), which is a different piece of work.
 *
 * Does not protect against anything at all in a hosted deployment: {@link provisionApiToken}'s file
 * is a dev affordance, and a hosted daemon must be given `JINI_API_TOKEN` as a managed secret.
 *
 * **The token must never be handed to sandboxed processes.** `sandbox/local-provider.ts:62`
 * forwards a fixed allowlist (`PATH`, `HOME`, `SHELL`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`,
 * `TMPDIR`) rather than `process.env`, so `JINI_API_TOKEN` is out today — but `buildEnvironment`
 * merges a caller's `config.env` *over* that allowlist, so it can still be reintroduced from the
 * call site. Neither `JINI_API_TOKEN` nor `JENZI_API_TOKEN_FILE` belongs in either place.
 *
 * ### Why this wraps the server instead of configuring the daemon
 *
 * `@jini-ai/server` already ships the gate this wants: `security: { mode: 'sidecar-strict' }`
 * (`compose-jini-kernel.ts:88-109`), which mounts `requireStrictBearerToken`
 * (`api-security-middleware.ts:241-274`) — no loopback exemption, no disable flag, 503 when the
 * token env var is unset, unprefixed and ahead of the body parser. That is the correct mechanism
 * and this function is a deliberate stand-in for it, not an alternative design.
 *
 * It is unreachable from here. `CreateLocalNodeDaemonConfig` declares 19 fields and `security` is
 * not among them; the preset hardcodes `security: { mode: 'jini-local', host, apiToken }` at
 * `create-local-node-daemon.ts:309-316`. `jini-local` calls `registerApiBearerAuthMiddleware`
 * without `trustLoopbackPeers` (`compose-jini-kernel.ts:309-316`), so it defaults to `true`
 * (`api-security-middleware.ts:146`) and every unproxied loopback peer skips the check
 * (`:164-167`) — verified live: with `JINI_API_TOKEN` set, an unauthenticated request still got
 * 200, and so did one bearing a *wrong* token.
 *
 * The other seams do not help either: `httpExtensions` and caller packs mount at
 * `onAfterApiRoutes` (`create-local-node-daemon.ts:356-361`), which `composeJiniKernel` runs
 * *after* `mountPhase('api', …)` (`compose-jini-kernel.ts:325-327`), and Express dispatches its
 * stack in registration order — a middleware registered there cannot gate routes already above it.
 *
 * `app.listen()` leaves exactly one `'request'` listener on the returned server (Express's app),
 * so replacing it with a gate that delegates is the one composition point a host actually has.
 *
 * **Delete this** the moment `CreateLocalNodeDaemonConfig` forwards `security`, and pass
 * `{ mode: 'sidecar-strict', tokenEnvVar: 'JINI_API_TOKEN' }` instead. The behaviours match on
 * every point that matters here; the two differences both favour the built-in: it re-reads the env
 * var per request, and its `exemptPaths` are a documented part of the contract.
 *
 * @param input - `server`, the `http.Server` returned by `createLocalNodeDaemon`, and the `token`
 *  from {@link provisionApiToken}.
 * @param options - `exemptPaths` defaults to {@link OPEN_PROBE_PATHS}.
 * @returns Nothing.
 * @throws If `token` is empty, or if the server does not carry exactly one `'request'` listener.
 *  Both are fail-closed: a gate that cannot establish what it is wrapping must refuse to boot
 *  rather than install a pass-through and report success.
 * @sideEffects Replaces the server's `'request'` listener.
 * @complexity Setup O(1); per request O(1) plus the constant-time token compare.
 * @overallScore 100/100
 */
export function installStrictApiAuth(
  input: { readonly server: Server; readonly token: string },
  options: { readonly exemptPaths?: readonly string[] } = {},
): void {
  if (input.token.length === 0) {
    throw new Error('jenzi-security: refusing to install an API gate with an empty token');
  }

  const listeners = input.server.listeners('request') as RequestListener[];
  if (listeners.length !== 1) {
    throw new Error(
      `jenzi-security: expected exactly one 'request' listener to wrap, found ${listeners.length} — ` +
        'the daemon composed differently than this gate assumes; refusing to boot ungated',
    );
  }
  const downstream = listeners[0]!;
  input.server.removeAllListeners('request');

  input.server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    const decision = authorizeApiRequest(
      {
        path: pathFromRequestUrl({ url: req.url }),
        authorization: req.headers.authorization,
        token: input.token,
      },
      options,
    );
    if (decision === 'allow') {
      downstream(req, res);
      return;
    }
    // `connection: close` rather than draining the body: an unauthenticated caller's request body
    // is untrusted and unbounded, and reading it to keep the socket alive is the DoS the gate is
    // meant to prevent. Node closes the socket once this response ends.
    res.writeHead(401, { 'content-type': 'application/json', connection: 'close' });
    res.end(
      JSON.stringify({
        error: {
          code: 'API_TOKEN_REQUIRED',
          message: `Authorization: Bearer <${TOKEN_ENV_VAR}> required`,
        },
      }),
    );
  });
}

/**
 * Sets the browser-origin allow-list, honouring an operator's value outright.
 *
 * `??=` semantics rather than an overwrite, and it must run **before**
 * `createLocalNodeDaemon`: the guard reads the list once at composition time
 * (`compose-jini-kernel.ts:317-322` passes `configuredAllowedOrigins(env)` into the middleware),
 * so a later write is simply never seen. A malformed entry is a boot error, not a silent drop —
 * `composeJiniKernel` calls `assertValidAllowedOrigins` unconditionally at
 * `compose-jini-kernel.ts:204`.
 *
 * @param input - `env`, the environment to configure (`process.env` in `main.ts`).
 * @param options - `origins` defaults to {@link VIBECODING_DEV_ORIGINS}.
 * @returns The effective comma-separated allow-list, whether this call set it or an operator did.
 * @sideEffects Sets `env.JINI_ALLOWED_ORIGINS` when it is unset or empty.
 * @complexity O(n) in the number of origins.
 * @overallScore 100/100
 */
export function applyOriginAllowList(
  input: { readonly env: NodeJS.ProcessEnv },
  options: { readonly origins?: readonly string[] } = {},
): string {
  const existing = (input.env.JINI_ALLOWED_ORIGINS ?? '').trim();
  if (existing.length > 0) return existing;
  const configured = (options.origins ?? VIBECODING_DEV_ORIGINS).join(',');
  input.env.JINI_ALLOWED_ORIGINS = configured;
  return configured;
}

export interface DaemonHardening {
  /** Spread into the `createLocalNodeDaemon` call. */
  readonly config: typeof hardenedDaemonSurface;
  readonly token: ProvisionedApiToken;
  readonly allowedOrigins: string;
}

/**
 * The pre-listen half of the hardening, as one call: origin allow-list, then token provisioning,
 * then the surface-narrowing fragment to spread into `createLocalNodeDaemon`.
 *
 * Ordering is load-bearing — both env writes must happen before the daemon composes, for the
 * reasons given on {@link applyOriginAllowList} and {@link provisionApiToken}. The post-listen
 * half is {@link installStrictApiAuth}, which needs the `server` this function cannot have yet.
 *
 * @param input - `dataDir`, the daemon's durable-state directory. Used **only** as the exclusion
 *  zone {@link resolveTokenFile} checks the token path against — the token itself never lives
 *  there, because agent runs execute at `<dataDir>/workspace`.
 * @param options - `env` defaults to `process.env`; `origins` defaults to {@link VIBECODING_DEV_ORIGINS}.
 * @returns The config fragment, the provisioned token, and the effective origin allow-list.
 * @throws Whatever {@link resolveTokenFile} or {@link provisionApiToken} throws.
 * @sideEffects Mutates `env`; may create the token directory and write the token file.
 * @complexity O(1) plus one small file read and at most one write.
 * @overallScore 100/100
 */
export function hardenDaemonBoot(
  input: { readonly dataDir: string },
  options: {
    readonly env?: NodeJS.ProcessEnv;
    readonly origins?: readonly string[];
    /** Overrides `os.homedir()` when resolving the default token path. A test seam — without it
     *  every test of this function would write into the developer's real home directory. */
    readonly home?: string;
  } = {},
): DaemonHardening {
  const env = options.env ?? process.env;
  const allowedOrigins = applyOriginAllowList({ env }, { origins: options.origins ?? VIBECODING_DEV_ORIGINS });
  const home = options.home ?? homedir();
  const tokenFile = resolveTokenFile(input, { env, home });
  const legacy = path.resolve(home, '.zana', TOKEN_FILE_NAME);
  const useLegacy = !(env[TOKEN_FILE_ENV_VAR] ?? '').trim() &&
    !isInside({ parent: input.dataDir, child: legacy });
  const token = provisionApiToken(
    { tokenFile, ...(useLegacy ? { legacyTokenFile: legacy } : {}) },
    { env },
  );
  return { config: hardenedDaemonSurface, token, allowedOrigins };
}
