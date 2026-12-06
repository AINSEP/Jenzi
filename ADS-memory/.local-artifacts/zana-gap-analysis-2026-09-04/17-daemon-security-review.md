# Security Agent(Dispatched) — Zana daemon security review

- Date: 2026-09-05
- Scope: `apps/server` (`createLocalNodeDaemon`, `local-daemon-v1`, 14 active features), the Jini
  packages behind it (`@jini-ai/server`, `@jini-ai/http-kit`, `@jini-ai/daemon`, `@jini-ai/core`),
  and one host-environment secret exposure.
- Method: source reading with `file:line` citations, plus live read-only probes against the daemon
  running on this machine at `127.0.0.1:5473` (pid 73190). No application code was changed in
  either repo. The only state written was one durable run row in the daemon's gitignored dev
  sqlite (`apps/server/.zana-data`), created to prove the delegated-tool path end-to-end.

---

## Summary

The delegated-principal warning is, for Zana, **correct in its conclusion and wrong about its
reason** — and the reason is the part that matters, because it is what stops being true the moment
Zana ships its first tool. Nothing reachable today executes as `anonymous-delegated`; the caveat in
the warning is **not** reachable in the shipped feature set. But the mechanism the warning credits
for that (`@jini-ai/core`'s "identity layer, fail-closed on an unknown subject") **is not present in
this composition at all**. The real protection is four deny-all `ToolPolicy` defaults on the only
four registered tools.

The bigger finding is the one the warning frames everything else against: **the daemon has no
authentication whatsoever**. Every `/api` route is reachable by any process running as this user,
because no bearer token is configured, and because the loopback exemption and the origin guard both
pass a request that simply omits an `Origin` header. That is a normal posture for a local dev
daemon. It is not a normal posture for the process that Zana intends to point AI-generated code at,
and it is the boundary the Studio work will land on.

The secret exposure is real, is not caused by Zana, is not in git, and is broader than reported:
**twelve** live credentials, exported from `~/.bash_profile`, inherited by every process this user
launches — including the Zana daemon.

**Escalate to the user today:** the credential exposure (Finding S1) — rotation is the user's call
and every hour those keys stay live is exposure. Everything else is a design decision that can wait
for the next planning pass.

---

# Findings

## F1 — The daemon authenticates nobody. Any local process has full API access. (High)

**Reachable now. Proven live.**

Three independent gates are all open:

1. **No bearer token is configured.** `apps/server/src/main.ts:22` calls `createLocalNodeDaemon`
   without `apiToken`, and nothing sets `JINI_API_TOKEN`. The gate is *conditional on the token
   existing*:

   `packages/http-kit/src/api-security-middleware.ts:141-143`
   ```ts
   export function registerApiBearerAuthMiddleware(app, deps = {}) {
     ...
     if (!isApiTokenMiddlewareEnabled(tokenConfig, env)) return;   // registers ZERO middleware
   ```
   The doc says so explicitly (`:135`): "Registers zero middleware (a deliberate no-op, not a bug)
   when no token is configured."

2. **Even with a token, loopback peers skip it.** `trustLoopbackPeers` defaults to `true`
   (`api-security-middleware.ts:146`), and `compose-jini-kernel.ts:310-317` does not pass `false`.
   The exemption is withheld only from requests carrying proxy-forwarding headers
   (`api-security-middleware.ts:158-163`). A co-resident process sends none. The dep's own doc
   (`:95-104`) names this case: "Set to `false` for any deployment where a process other than a
   trusted local client can open a loopback connection."

3. **The origin guard passes any request with no `Origin` header.**
   `api-security-middleware.ts:315-319` — `if (origin == null || origin === '') { next(); return; }`.
   The per-route `requireSameOrigin` guard behaves the same way:
   `origin-validation.ts:243-244` returns `true` on a missing `Origin` when the `Host` header names
   the bound address, which is what every non-browser client sends by default.

The origin guard is an anti-CSRF control against *browsers*. It is not, and does not claim to be,
isolation from other local processes.

**Proven live, unauthenticated, no headers beyond `Content-Type`:**

| Request | Result |
|---|---|
| `GET /api/agents` | 200 — full agent-CLI inventory: ids, availability, **versions**, and `"authStatus":"ok"` for Claude Code |
| `GET /api/editors` | 200 — installed editors with resolved filesystem paths (`/Applications/Cursor.app`, `/usr/local/bin/code`, `/Applications/Antigravity.app`, …) |
| `GET /api/daemon/status` | 200 — version, host, port, **absolute dataDir**, pid |
| `GET /api/tools/search?q=a` | 200 — enumerates every registered tool with descriptions |
| `POST /api/runs` | 201 — a durable run row, `"started":true` |

`POST /api/runs` carries `requireSameOrigin: true` (`packages/http-kit/src/runs.ts:150-153`) and
still succeeded, which is the empirical proof that `requireSameOrigin` does not gate a non-browser
caller. By the same route-level logic, `POST /api/daemon/shutdown`
(`packages/http-kit/src/daemon-status.ts:92-94`) is reachable the same way — a one-request DoS. I
did not call it, since it would have killed the user's running daemon.

**Impact today:** host fingerprinting (installed tooling, absolute paths, which AI CLIs are
authenticated), unbounded durable writes, and remote-shutdown DoS — all from any process with this
uid: an npm `postinstall`, an editor extension, anything the user runs.

**Impact on the roadmap:** this is the boundary AI-generated code will sit behind. Anything Zana
later exposes through this daemon inherits "no authentication" as its default.

**Recommendation.** Two lines, both in `apps/server/src/main.ts`:

- Generate a random token per boot, put it in `process.env.JINI_API_TOKEN` before
  `createLocalNodeDaemon`, and write it into the existing `<dataDir>/daemon.json` discovery record
  that the preset already maintains (`create-local-node-daemon.ts:60`, `:400-410`) — so local
  clients that can read the data dir can authenticate and everything else cannot.
- That alone is insufficient while `trustLoopbackPeers` defaults `true`. `createLocalNodeDaemon`
  does not expose that flag, so either (a) raise it with Jini as a `CreateLocalNodeDaemonConfig`
  passthrough, or (b) switch Zana to `composeJiniKernel` with
  `security: { mode: 'sidecar-strict', tokenEnvVar: 'ZANA_API_TOKEN', host }`, whose gate has
  **no loopback exemption and no disable flag** (`api-security-middleware.ts:262-264`,
  `compose-jini-kernel.ts:288-298`). Option (b) is the posture that matches "another process on
  this machine is not trusted", which is exactly Zana's stated threat model once the Studio runs
  generated code.

**Tradeoff, stated:** a strict token breaks any client that currently relies on the loopback
exemption — today that means curl-based debugging and any hand-run script. That is the point of it.

---

## F2 — The delegated-principal warning credits a protection this composition does not contain (High for the roadmap; not exploitable today)

### What can be reached as `anonymous-delegated` today: nothing.

The daemon registers exactly four tools, and I confirmed the set from the live catalog rather than
from source: `terminal.create`, `daemon.db.inspect`, `daemon.db.verify`, `daemon.db.vacuum`. Only
two features contribute tools (`builtin-features.ts:466` terminal, `:492-496` daemonDb) and Zana
passes `packs: []` (`apps/server/src/main.ts:22`) and no `toolRegistrations`.

All four take a **deny-all** `ToolPolicy` by default, and `builtin-features.ts` overrides neither:

- `packages/daemon/src/terminal-session.ts:79-81` — `denyAllTerminalCreatePolicy = { authorize: () => 'deny' }`, taken as the default at `:415`.
- `packages/http-kit/src/db-ops.ts:112-114` — `denyAllDaemonDbPolicy = { authorize: () => 'deny' }`, taken as the default at `:147`.

`authorizeToolInvocation` (`packages/core/src/tool-registry.ts:283-301`) runs the policy first and
returns `deny` unconditionally on a `'deny'` decision, so nothing downstream can reverse it.

**Proven end-to-end.** I started a run, then called the delegated route naming each dangerous tool:

```
POST /api/delegated-tool-calls  {"toolId":"daemon.db.inspect"}  -> 403 TOOL_OPERATION_DENIED
POST /api/delegated-tool-calls  {"toolId":"terminal.create","input":{"cwd":"/tmp"}} -> 403 TOOL_OPERATION_DENIED
GET  /api/daemon/db                                             -> 403 TOOL_OPERATION_DENIED
```

Note the third: that route runs as the *trusted* `local-daemon` principal
(`builtin-features.ts:509`) and is denied too. The deny is about the policy, not the identity.

**So: is the warning's caveat — "a tool with a permissive ToolPolicy and no internal permission
check would still execute for" this principal — reachable in the shipped feature set? No.** There
is no such tool. Do not treat this as a live vulnerability.

### The part that is wrong, and why it matters

The warning text (`packages/server/src/builtin-features.ts:122-131`) says the denial comes from
"the identity layer … fail-closed on an unknown subject", and the constant's own doc
(`:110-113`) cites `identity/authorize.ts`'s `principals.findById(...)`.

That file is **`packages/cms/src/identity/authorize.ts`** — the only `authorize.ts` in the Jini
tree. `@jini-ai/cms` is **not a dependency of `@jini-ai/server`** (`packages/server/package.json`
lists `agent-runtime`, `core`, `daemon`, `http-kit`, `sidecar`, `sqlite`, `better-sqlite3`,
`express` — no `cms`). In Zana, `@jini-ai/cms` appears only in `apps/admin/package.json:20`, a
browser app. There is no principal table, no `findById`, and no identity layer anywhere in the
daemon's composition.

Which means the fail-closed behaviour the warning promises **does not exist here**, and the residual
risk it describes is not a corner case — it is the *only* mode this composition has. Every future
tool is protected by exactly one thing: whatever `ToolPolicy` it was registered with.

And the permissive shape is a real, documented convention in this codebase, not a hypothetical:
`packages/cms/src/core/tools/registration-kit.ts:466` registers with
`policy: { authorize: () => "allow" }` by design, deferring the decision to a permission check
inside the domain function — a check that resolves against a principal table the daemon does not
have.

**Recommendation — a concrete identity model for Zana.**

Supply `resolveDelegatedPrincipal` now, while there is nothing to break. The seam exists:
`create-local-node-daemon.ts:187` → `builtin-features.ts:585`.

```
Studio-issued run  ->  principal { id: `zana:studio:${runId}`, roles: ['generated-code'] }
Zana's own UI      ->  principal { id: 'zana:operator', roles: ['operator'] }
unknown / no match ->  throw (refuse the request) — never a fallback identity
```

Resolve it from the `runId` the request already carries (`DelegatedToolExecuteRequest.runId`,
`delegated-tools.ts:38`, already validated against the live lifecycle before the bridge runs,
`delegated-tools.ts:23-26`), by looking up which surface started that run. Then make every tool Zana
registers deny `generated-code` in its **own `ToolPolicy`**, not in a handler-internal check — in
this composition the policy is the only enforcement point that exists.

**Tradeoff, stated plainly:** this is real work — Zana has to durably record run provenance
(which surface started each run) to resolve a principal at all, and that is a schema-and-lifecycle
change, not a config line. The cheap alternative is to keep the anonymous default and rely on
per-tool deny-all policies. That is genuinely safe *today* and is not wrong for a prototype. It
fails the first time someone registers a tool the way `registration-kit.ts` registers them, and it
fails silently — a permissive policy is not a boot error, not a warning, and not visible in the
active-features line. Given that Zana's explicit purpose is to run AI-generated code, I recommend
paying the cost before the first tool ships, not after.

---

## F3 — Two of the fourteen features are permanently inert and cannot be made to work through this preset (Medium)

`terminal` and `daemonDb` mount routes, register four tools, seed a queryable catalog — and deny
every call, including from the trusted principal (proven in F2).

Worse, they cannot be fixed in place. `CreateLocalNodeDaemonConfig` exposes
`terminal.{resolveWorkspaceRoot, principal}` and `daemonDb.principal`
(`builtin-features.ts:151-157`) but **no `policy`**, and `builtin-features.ts:466` / `:492`
construct the registrations without one. There is no supported way through
`createLocalNodeDaemon` to authorize `terminal.create` or `daemon.db.*`.

`terminal` is doubly blocked: `resolveRoot` also defaults to `denyAllWorkspaceRoots`
(`builtin-features.ts:470`), so `POST /api/terminals` returns 404 at
`packages/http-kit/src/terminals.ts:152-163` before the executor is even consulted.

So today these two features contribute attack surface, two durable catalog entries advertising a
PTY tool, and zero function.

**Recommendation.** Turn them off — one line, no behaviour lost:

```ts
const daemon = await createLocalNodeDaemon({
  dataDir, packs: [], port,
  features: { terminal: false, daemonDb: false },
});
```

The doc for `features` (`create-local-node-daemon.ts:212-216`) confirms this removes **both routes
and tools**, so the pty tool is absent from the registry rather than merely unrouted. When Zana
genuinely needs a terminal for the Studio, take it up with Jini as a `policy` passthrough rather
than working around it.

---

## F4 — Unauthenticated arbitrary-egress through the model proxy (Medium now, High hosted)

`modelProxy` is BYOK — the caller supplies `apiKey` in the body, and the route never reads a
server-side credential (`packages/http-kit/src/model-proxy.ts:48-54`). No stored secret is at risk.

But `baseUrl` and `extraHeaders` are caller-controlled and validated only for *type*:

`model-proxy.ts:238-241` — `if (body.baseUrl !== undefined && typeof body.baseUrl !== 'string')`
`model-proxy.ts:250-252` — `if (body.extraHeaders !== undefined && !isRecord(body.extraHeaders))`

No scheme check, no host allowlist, no private-IP rejection. So any local caller can make the daemon
process issue an outbound POST to an arbitrary URL with arbitrary headers. On a dev laptop that is a
minor pivot. In the hosted future stated in the brief, it is textbook SSRF — reaching cloud instance
metadata or an internal service from inside the trust boundary.

The module's own security note (`model-proxy.ts:212-222`) says the BYOK design "only stays safe
because … `guardSameOrigin`" runs first. Per F1, that guard does not stop a non-browser caller.

**Recommendation.** Disable it until Zana actually needs it — `features: { modelProxy: false }` —
and when it is turned on, validate `baseUrl` against a per-provider host allowlist before hosting.

---

## F5 — `research` spends an operator-held Tavily key with no authentication (Medium, conditional)

`POST /api/research/search` resolves its credential from the daemon's own process environment by
default: `packages/http-kit/src/research.ts:166` — `process.env.TAVILY_API_KEY?.trim()`.

Unlike `modelProxy`, this is *not* BYOK: the key belongs to whoever started the daemon, and any
local caller can spend it. Zana wires no `resolveCredentials` override
(`builtin-features.ts:610-614` passes `{}`).

**Conditional, and not currently live:** `TAVILY_API_KEY` is not in this daemon's environment (I
enumerated the running process's env var names — see S1), so the route returns a clean 503
`NOT_CONFIGURED` today. It becomes live the moment that key is exported. I did not probe the route,
to avoid spending a credit if I was wrong about the env.

**Recommendation.** `features: { research: false, connectors: false, xai: false }` until Zana has a
product reason for each. `connectors` is already fully inert by construction — every provider slot
is unconfigured (`builtin-features.ts:598`), so all its routes 503 (`connectors.ts:15-23`) — and
`xai`'s status route confirmed `{"connected":false}` unauthenticated. Neither is a live risk; both
are surface with no current purpose, and `xai` additionally binds a fixed loopback OAuth listener on
port 56121 during a flow (`builtin-features.ts:625-627`).

---

## F6 — The Studio's browser calls to the daemon are currently blocked, and the obvious fix widens the guard (Medium — design decision, flag before someone "fixes" it)

`apps/studio/vite.config.ts:20` proxies `/api` to the daemon with `changeOrigin: true`. That
rewrites `Host` to `127.0.0.1:5473` but forwards the browser's `Origin: http://localhost:5273`
unchanged.

The guard then rejects it, because the origin's **port** must be in the daemon's allowed set
(`origin-validation.ts:212-214`: `if (!ports.map(String).includes(originPort)) return false`), and
that set is `[5473]` plus `JINI_WEB_PORT` (`origin-validation.ts:99-108`).

**Proven live:**
```
GET /api/agents  (no Origin)                        -> 200
GET /api/agents  -H 'Origin: http://localhost:5273' -> 403 {"error":"Cross-origin requests are not allowed"}
```

So the Studio's **GETs work** (browsers omit `Origin` on same-origin GETs) and its **POSTs will
403** (browsers do send `Origin` on same-origin POSTs). The vite.config comment at `:17-19` — "the
browser sends same-origin requests and the daemon's origin guard stays on" — is half right: the
proxy makes the request same-origin *from the browser's perspective*, but the daemon still sees the
forwarded browser `Origin` and compares it against its own port.

This will surface as a mysterious 403 on the first Studio POST. The tempting fixes are both worse
than they look: `JINI_WEB_PORT=5273` admits `http://localhost:5273`, `http://127.0.0.1:5273` **and**
`https://` variants and any private-LAN host on that port (`origin-validation.ts:205-215`);
`JINI_ALLOWED_ORIGINS` admits an exact origin and is the narrower of the two.

**Recommendation.** Use `JINI_ALLOWED_ORIGINS=http://localhost:5273` (exact origin), not
`JINI_WEB_PORT`. And note that once you allow the Studio's origin, *anything served from that
origin* — including an AI-generated app preview rendered same-origin — inherits full browser access
to the daemon. The Studio has **no** iframe, `srcdoc`, `blob:`, `eval`, or `new Function` today (I
searched `apps/studio/src`), so generated code does not execute yet and this is not currently
exploitable. When it does, serve previews from a **separate origin** — a distinct port or an
opaque-origin sandboxed iframe — so the allowlist entry never covers them.

---

## F7 — Unauthenticated durable writes to the event log (Low)

`POST /api/runs` succeeds unauthenticated (proven, F1) and writes durably to the sqlite event log.
No driver is attached — Zana passes neither `onRunStarted` nor `resolveRunInput`
(`apps/server/src/main.ts:22`), so `onStarted` stays `undefined` (`builtin-features.ts:325-333`)
and no agent subprocess is spawned. The exposure is unbounded row growth: a loop fills the disk.
Fixed by F1's authentication; no separate action needed.

## F8 — Tool enumeration is unauthenticated (Low)

`GET /api/tools/search` and `GET /api/tools/:id` returned the full registered-tool set with
descriptions, unauthenticated (proven, F1). Reconnaissance value only while every tool denies; it
becomes a target list the moment Zana registers a tool that does not. Fixed by F1.

---

# Environment secret exposure

## S1 — Twelve live credentials are exported from `~/.bash_profile` into every process this user runs (High — escalate today)

**Not caused by Zana. Not in git. Broader than reported.**

### What is exposed

I enumerated the environment of the *running Zana daemon* (pid 73190) — 54 variables, of which
twelve are secret-named. **Names only; no value was read, printed, or written anywhere:**

`CLAUDE_CODE_MESSAGING_TOKEN`, `CLOUDFLARE_API_TOKEN`, `FLY_API_TOKEN`, `GEMINI_API_KEY`,
`GITHUB_ACCESS_TOKEN`, `NAME_COM_ACCESS_TOKEN`, `NETLIFY_ACCESS_TOKEN`, `NPMJS_ACCESS_TOKEN`,
`NVIDIA_API_KEY`, `RENDER_API_KEY`, `TOVU_ADMIN_PASSWORD`, `VERCEL_ACCESS_TOKEN`.

The reported three (NVIDIA, GitHub, Claude Code messaging) are a subset. The set includes
deploy-and-publish credentials — npm, Vercel, Netlify, Fly, Cloudflare, Render, a registrar — which
is a supply-chain-shaped blast radius, not just a billing one.

### How they got there

**Not a dev-server launch path, and nothing in Zana.** Eleven of the twelve are hardcoded
`export NAME=value` lines in **`~/.bash_profile`** (mode `0644`). `CLAUDE_CODE_MESSAGING_TOKEN` is
injected separately by the Claude Code harness. Every process started from any shell inherits all of
them.

They are visible to any same-uid process because macOS's `KERN_PROCARGS2` returns argv **and the
environment block** together, and the standard tools read both. Confirmed empirically:
`pgrep -fl NVIDIA_API_KEY` matched **6 live pids**, and `ps -Eww -o args=` on the daemon returned
its full environment — both without elevated privileges. That is exactly the interface the
observation came through.

### Zana's own code and scripts are clean

- `package.json`, `apps/*/package.json`: plain scripts (`node src/main.ts`, `vite`). No inline
  assignments, no `env VAR=`.
- `apps/server/setup-links.sh`: symlinks only, sets no secret.
- No `KEY=value` prefix anywhere in the repo's scripts.

The one live process I found with inline env in argv is an agent-issued
`bash -c 'cd … && ZANA_DATA_DIR=… PORT=… nohup node src/main.ts …'` (pid 73188). Those values are
harmless, but it demonstrates the second mechanism worth knowing: a wrapper shell's argv retains the
entire command string, including any inlined secret, for that shell's whole lifetime.

### Git status: clean

- All **835 objects across all 4 commits** of `/Users/la/Programming/Zana` scanned for
  `nvapi-`, `ghp_`, `github_pat_`, `gho_`, `sk-ant-`, `xai-`, `tvly-`, `AIza` token shapes — **no
  hits**.
- All 668 tracked files at HEAD scanned separately — **no hits**.
- `.gitignore` covers `.env` and `.env.*`. No `.env` exists in the repo.
- `~/.bash_profile` is not inside any git repository.

**No rotation is needed for a git leak. Rotation is needed for the process-table exposure.**

### The Zana-specific consequence

Connect this to F1. The daemon holds all twelve credentials in its environment, has no
authentication, and is the process Zana intends to point AI-generated code at. Today no route
discloses `process.env` — but `research.ts:166` shows the shipped pattern is to read credentials
straight from it. Any future Zana tool that reports environment, shells out, or embeds env in an
error message turns a debugging convenience into twelve-credential disclosure.

### Recommendation

1. **Rotate all twelve.** They have been readable by every process this user has run, for as long as
   they have been in `~/.bash_profile`. Prioritise the ones with write authority over things other
   people consume: `NPMJS_ACCESS_TOKEN`, `GITHUB_ACCESS_TOKEN`, `VERCEL_ACCESS_TOKEN`,
   `CLOUDFLARE_API_TOKEN`, `NAME_COM_ACCESS_TOKEN`.
2. **Stop exporting them globally.** Move them to the macOS Keychain, or to per-project gitignored
   `.env` files loaded by `direnv` only inside the directory that needs them. A key that is not in
   the daemon's environment cannot be read out of the daemon's environment.
3. **Never inline a secret in a command line** — not `env VAR=… cmd`, not `VAR=… cmd`, and
   especially not inside a `bash -c '…'` string, whose argv keeps it for the process's lifetime.
   Export in the shell first, then launch.
4. **`chmod 600 ~/.bash_profile`** — currently `0644`. This does not fix the process-table exposure;
   it removes one unnecessary read path.

---

# Recommended immediate config change

One edit to `apps/server/src/main.ts:22`, no behaviour lost, surface cut from 14 features to 9:

```ts
const daemon = await createLocalNodeDaemon({
  dataDir,
  packs: [],
  port,
  // terminal + daemonDb: deny every call through this preset and expose no policy seam (F3).
  // modelProxy: unvalidated caller-controlled baseUrl/extraHeaders (F4).
  // research/connectors/xai: no product use yet; research spends an operator key (F5).
  features: {
    terminal: false,
    daemonDb: false,
    modelProxy: false,
    research: false,
    connectors: false,
    xai: false,
  },
});
```

Leaves active: `health`, `runs`, `agents`, `hostTools`, `activeContext`, `toolCatalog`,
`delegatedToolCalls`, `daemonStatus`. `capabilities` is the blunter instrument — `{ 'net:egress':
false }` drops all four egress features in one line and makes re-enabling one a **boot error** naming
both halves (`feature-activation.ts:11-16`), which is the stronger guarantee if Zana wants egress
off as a standing policy rather than a current preference.

Neither of these is a substitute for F1. Narrowing the surface reduces what an unauthenticated caller
can reach; it does not make the caller authenticated.

---

# What I could not determine

- Whether `resolveDelegatedPrincipal` can resolve run provenance today without a schema change. I
  did not trace whether `RunLifecycle` durably records *which surface* started a run; F2's
  recommendation assumes it does not, which is the conservative reading.
- Whether the reported tokens were observed in an argv or in an environment block. The process the
  coordinator saw has exited — a full scan of the current process table for both token prefixes and
  any `*_TOKEN`/`*_KEY`/`*_SECRET` assignment in argv returned zero. The `~/.bash_profile` export
  plus `pgrep -f`'s env visibility explains the observation completely and is confirmed; an
  additional argv-inlining incident cannot be ruled out from here.

# Human sign-off

| Finding | Severity | Sign-off required |
|---|---|---|
| S1 credential exposure | High | **Yes — today** |
| F1 no daemon authentication | High | Yes |
| F2 delegated identity model | High (roadmap) | Yes |
| F3 inert terminal/daemonDb | Medium | No — config only |
| F4 model-proxy egress | Medium / High hosted | Yes before hosting |
| F5 research credential | Medium (conditional) | No — config only |
| F6 Studio origin allowlist | Medium | Yes — architectural |
| F7/F8 | Low | No |
