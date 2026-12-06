# Zana server — reuse plan from Tovu's server

Software Architect (dispatched subagent), 2026-09-05. Persona loaded from
`AI-Dev-Shop/agents/software-architect/skills.md`; evidence rules from
`framework/governance/anti-hallucination-policy.md`.

**Scope.** `Tovu/apps/website/` mapped read-only. Nothing built, nothing modified, no tests run,
no installs. Every load-bearing claim carries a `file:line`. Anything not directly inspected is
marked **UNVERIFIED**.

**Prior art not repeated here.** `00-SESSION-HANDOFF.md` §4/§6 covers the admin port and the
ports-and-adapters spike. This document covers only the server.

---

## 0. The headline, before the detail

Three findings reorder the work. **The first inverts part of the brief.**

1. **For the server host: do not reuse Tovu — Jini already has the path Tovu skipped.**
   `@jini-ai/server` (2,625 LOC) exports `createLocalNodeDaemon`, described in its own source as
   the preset that lets *"a brand-new product boot a running daemon process by implementing zero
   interfaces"* (`Jini/packages/server/src/create-local-node-daemon.ts:1-11`). **Tovu does not use
   it.** A search for `@jini-ai/server`, `@jini-ai/sidecar`, `@jini-ai/desktop-host` across Tovu's
   `apps/`, `packages/`, `development/` returns nothing, and none appears in Tovu's root
   `package.json`. Tovu hand-wrote `agent-daemon-server.ts` (1,155 lines) instead.

   The brief for this analysis was "find what Tovu's server does and reuse it." For the host layer
   the right answer is the opposite: Tovu did it the hard way, and copying it would inherit 1,155
   lines of work Jini ships as one function call. **Anyone reading this document in order to copy
   Tovu's daemon should stop and read `create-local-node-daemon.ts` instead.** Tovu remains the
   right model for composition, boot, supervision and routing shape (§2b) — just not for the host.

2. **`@jini-ai/sandbox` already exists, and nothing imports it.** *"Boot an environment, mount
   files, install deps, run commands, preview, and tear down — behind one interface with a
   driver-neutral core"*, with an E2B **Firecracker microVM** driver and a
   `default-vite-react-template.ts`. That is Zana's core product mechanism — running the app the
   user vibecoded — already built and already specified as a port
   (`Jini/packages/sandbox/src/core/ports.ts`).

   It also answers the isolation question directly: **running AI-generated code requires sandboxing,
   all three competitors built it first because it cannot be retrofitted (handoff §5), and in Jini
   the isolation seam is already solved.** The consequence is specific and cheap: Zana can ship a
   local child-process driver first and swap in Firecracker for hosted **without touching a single
   caller**, because `SandboxProviderPort` is the seam. Retrofitting isolation is hard; retrofitting
   a driver behind an existing port is not. Take the port now even if the first driver is
   unisolated — that is the decision that stays cheap. See §7.3.

3. **`@jini-ai/http-kit` is not Tovu's HTTP layer.** Tovu's product server is plain Express
   (`server/runtime/composition/app.ts:1` — `import express from "express"`). Across 11 non-test
   `@jini-ai/http-kit` import sites in `apps/website/src`, **ten are `import type`**; the single
   value import is `server/inbound/assistant/agent-daemon-server.ts:71-79`, inside a *different OS
   process*. Same shape for `@jini-ai/daemon`: 9 sites, 6 type-only.

**And one thing that is not reuse at all.** Everything in this document's (a)/(b)/(c) buckets is
reuse — import it, promote it, or skip it. There is a fourth bucket, defined in §7.2, and it is the
honest part of the answer:

> **(d) — no prior art in Tovu *or* Jini. Zana invents it.**
> - The **app registry**: N apps ↔ their sandboxes ↔ their lifecycles ↔ where each one's data lives,
>   surviving a server restart.
> - The **generic entity port**: reading a generated app's data through the admin (open-queue item 1).

Bucket (d) is small in line count and large in risk. It is the part that cannot be sourced from
either codebase, and it is the reason for the differentiating bet in the first place.

A fourth finding is in §7. It is not about the plan — it is about whether "Zana is Tovu" holds at
all, and it is the one that could reorder the product rather than the sequence.

---

## 1. How Tovu's server boots and serves

### 1.1 Two processes, not one

| | Product server | Agent daemon |
|---|---|---|
| Entry | `apps/website/src/index.ts` (26.7 KB) | `server/inbound/assistant/agent-daemon-server.ts` (1,155 LOC) |
| Started by | `npm run dev:server` → `tsx watch`; prod `node dist/src/index.js` (root `package.json` scripts) | spawned by `server/runtime/lifecycle/daemon-supervisor.ts` (576 LOC) |
| HTTP | Express, `PORT ?? 3000` (`index.ts:31`) | Express, `127.0.0.1`, self-allocated port |
| Auth | cookie session, `requireAdminSession` (`inbound/admin-http/dev-auth.ts`, 342 LOC) | `Authorization: Bearer $TOVU_AGENT_DAEMON_TOKEN`, minted once per boot, fail-closed 503 when unset (`agent-daemon-server.ts:37-49`) |
| Owns | SQLite `content.db`, all product routes, admin SPA static | `@jini-ai/agent-runtime` CLI spawning, run lifecycle, tool execution |
| Jini value-imports | almost none | `@jini-ai/core`, `@jini-ai/daemon`, `@jini-ai/http-kit` route packs |

Both processes open the **same** SQLite file under WAL; the daemon is spawned only after the main
process finishes migrations, so they don't race (`agent-daemon-server.ts:15-19`). Disclosed caveat
in that same header: `TOVU_DB=memory` gives the daemon a disconnected store.

The split exists for a stated reason: *"Tovu does not spawn coding-agent CLIs itself"*
(`agent-daemon-server.ts:1-3`). Tool execution could **not** be split the other way, because
`@jini-ai/daemon`'s `DelegatedToolBridge` calls `lifecycle.emit()` directly into the run's event
log — the log the browser's SSE subscription is watching (`agent-daemon-server.ts:5-13`).

### 1.2 The composition root

`server/runtime/composition/app.ts` (1,382 LOC). Middleware order is explicit and commented as
load-bearing (`app.ts:882-910`):

```
express()
 → applyDevCors
 → applyRequestTracking (observability; first, so 404s are measured)
 → applySiteServingGate (a BLOCKED site refuses traffic before any route)
 → registerPaymentsWebhookRoute  (its own express.raw, ahead of the JSON parser — HMAC over raw bytes)
 → express.json({ limit: "15mb" })
 → ~33 × mountRoutes(app, createXModule(routeDeps))
 → express.static("/agent-icons")
```

**The module convention.** `server/runtime/composition/modules/types.ts` (27 LOC) defines
`ServerModuleHandle { name, registerRoutes?(app), start?(), bootModule? }`. Its own header calls
it *"an APPLICATION-COMPOSITION convention, not a core port… not a generic IoC container"*. 35
module files, 4,000 LOC total. Representative: `modules/menus.ts` (36 LOC) — six imports, one
factory, six `register*Route(app, deps)` calls.

`modules/core.ts:31-46` is the one that matters for anyone copying this: health/ready routes, then
`registerAuthRoutes`, then `app.use("/api/admin", requireAdminSession(deps))` — **in that order**,
because Express matches in registration order and mounting the gate before login registers means
total lockout with no recovery path.

**The deps bag.** `server/routes/types.ts` (1,501 LOC) defines `RouteDeps`; `composition/deps.ts`
(1,539 LOC) builds the SQLite-backed instance, `app.ts:261 createRouteDeps()` the in-memory one.
Every module takes a narrow `Pick`/subtype except `core`, which takes the full bag and says so.

**Boot.** `runtime/lifecycle/boot-lifecycle.ts` (158 LOC) — a typed `prepare`/`start`/`stop`
contract per `BootModule` with `criticality: "critical" | "optional"` and rollback-on-critical-
failure. `runtime/boot/bootstrap.ts` (105 LOC) composes the module list. `index.ts` is then thin:
build deps → `buildBootModules` → `runBootLifecycle` → `listen()`.

### 1.3 Size

| Area | LOC (non-test) |
|---|---|
| `server/inbound/admin-http` | 23,346 (238 route files) |
| `server/runtime` | 10,039 |
| `server/inbound/public-http` | 9,190 (24 route files) |
| `server/inbound/assistant` | 1,825 |
| `server/routes/types.ts` | 1,501 |
| **`server/` total** | **46,032** across 365 files |
| `features/` | ~99,000 across 721 files |
| `platform/` | ~19,200 across 177 files |

314 `app.<verb>(` registrations in `server/`.

---

## 2. The three-way split

### (a) Already in Jini — Zana imports, writes nothing

| Concern | Package | LOC | Note |
|---|---|---|---|
| **Daemon host preset** | `@jini-ai/server` | 2,625 | `createLocalNodeDaemon` + `composeJiniKernel` + feature/capability catalog. **Tovu doesn't use it.** |
| Agent run engine | `@jini-ai/daemon` | 10,343 | `agent-executor.ts` 3,971 (spawns agent CLIs), `run-lifecycle.ts` 1,103, `tool-executor.ts` 544, terminals, routines |
| Agent CLI registry | `@jini-ai/agent-runtime` | — | `AGENT_DEFS`, `resolveAgentLaunch`. Node-only by declaration |
| HTTP route packs | `@jini-ai/http-kit` | 11,074 | Express. `registerAgentRoutes`/`registerRunRoutes`/`registerToolCatalogRoutes`/`registerDelegatedToolRoutes`/`registerAttachmentRoutes`, SSE, bearer + origin middleware, `JINI_ROUTE_MANIFEST` |
| Content / identity / settings / media / taxonomy | `@jini-ai/cms` | 22,022 | identity 4,600, settings 4,273, media 3,181, navigation 2,490, content-types 2,313, taxonomy 1,663, entries 1,453. Depends only on `@jini-ai/core` — pure domain, no HTTP |
| Kernel / DI / tool registry | `@jini-ai/core` | — | `createToolRegistry`, `Pack`, `Bindings`. Zero dependencies |
| Durable event log + sqlite | `@jini-ai/sqlite` | 2,662 | |
| Sidecar process runtime | `@jini-ai/sidecar` | 1,453 | JSON-IPC 533, `allocatePort`, local daemon registry |
| **Execution / preview** | `@jini-ai/sandbox` | 1,126 | `./core` = 237-line `SandboxProviderPort`: boot, `mountFiles`, `installDependencies`, `startProcess`, **`getPreview()`**, `onFileChange`, `teardown`. `./e2b` = Firecracker microVM driver + `default-vite-react-template.ts` |
| Deploy | `@jini-ai/devops/deploy` | 2,888 | Cloudflare Pages 1,091, GitHub Pages 460, Netlify 343, Vercel 278 |
| Desktop shell ports | `@jini-ai/desktop-host` | 2,294 | `sidecar.ts` 184: spawn + readiness probe + graceful shutdown. Electron and Tauri assemblies |
| Wire contract | `@jini-ai/protocol` | — | run/event/journal/registry types, Zod-validated |

`@jini-ai/sandbox` deserves emphasis: its description is *"boot an environment, mount files,
install deps, run commands, preview, and tear down — behind one interface with a driver-neutral
core."* That is Zana's Studio preview requirement, already specified as a port
(`Jini/packages/sandbox/src/core/ports.ts:145-236`). **Tovu has no equivalent and no import of it**
— it is a Zana-shaped package that already exists.

### (b) Tovu-local but product-neutral — promotion candidates

Ordered by value to Zana.

> **Ranking override, stated explicitly.** I first ranked item 1 (`daemon-supervisor.ts`, 720 LOC)
> as "the way to supervise one agent daemon" — useful, but a supporting part. **That ranking was too
> low and I am overriding it.** Under §7.1's finding that Zana's server is a *supervisor* rather than
> a renderer, this file is the prototype for supervising **N sandboxes**: process-group detachment,
> automatic respawn, a backoff ladder, a crash-loop cap, on-demand `ensureStarted()` with a cooldown
> floor against respawn storms, and the `terminating`-vs-cap-tripped distinction that decides whether
> a manual restart is permitted. That is fleet-manager decision logic — already written, and
> deliberately unit-testable (its own header records that it was split out of `index.ts` so it could
> be tested at all). **It is the single highest-value thing in Tovu's server for Zana**, and it is
> valuable for a job it was not written to do.


| # | What | Where | LOC | Why it's neutral | Jini gap it fills |
|---|---|---|---|---|---|
| 1 | **Daemon supervisor** — spawn, process-group detachment, automatic respawn, backoff ladder, crash-loop cap, on-demand `ensureStarted()` with cooldown, `terminating` vs. cap-tripped distinction | `server/runtime/lifecycle/daemon-supervisor.ts` + `agent-daemon-port.ts` | 720 | Names no Tovu concept | `desktop-host/src/sidecar.ts` (184) does launch + readiness + graceful shutdown only — **no respawn, no backoff, no crash-loop policy** |
| 2 | **Boot lifecycle** — `prepare`/`start`/`stop` per module, `critical`/`optional`, rollback that never calls `stop()` on the failing module | `server/runtime/lifecycle/boot-lifecycle.ts`, `readiness-state.ts`, `runtime/boot/bootstrap.ts` | 366 | Pure convention | `server/src/host-bootstrap.ts` (189) has graceful shutdown only |
| 3 | **Daemon proxy hop** — bearer + verified-principal header, retry, known-failed short-circuit, streaming relay | `runtime/composition/modules/assistant-daemon-client.ts` | 320 | Neutral | `http-kit`'s `JINI_ROUTE_MANIFEST` exists *specifically* so proxies stop hand-copying paths (`route-manifest.ts:6-14`) — but no proxy implementation ships |
| 4 | Shared transport middleware — observability, body-size limit, dev CORS | `server/inbound/shared/` | 3 files | Neutral | — |
| 5 | Admin SPA static serving incl. `node:sea` single-executable assets | `inbound/admin-http/admin-static.ts` | 122 | Neutral | — |
| 6 | Dev TLS resolution, process error guards, production readiness gate | `runtime/boot/` | ~250 | Neutral | — |
| 7 | Egress policy / HTTP client | `platform/http/` | 604 | Neutral | `@jini-ai/platform` has fetch-with-timeout; **UNVERIFIED** whether it covers egress allowlisting |
| 8 | OAuth, mail | `platform/oauth` 2,678, `platform/mail` 793 | 3,471 | Neutral in shape | **UNVERIFIED** overlap with `@jini-ai/integrations` |

**Not a promotion candidate, despite looking like one:** the `ServerModuleHandle` convention
(`modules/types.ts`). Jini's `@jini-ai/server` already has the same idea, further along —
`defineJiniFeature` + `CapabilityId` + `JINI_PROFILES` + `resolveFeatureActivation`, with route
*phases* (`probe` / `api` / `status`), enforced mount ordering, and a boot error when an explicitly
enabled feature's capability is denied (`Jini/packages/server/src/feature.ts:14-20`,
`compose-jini-kernel.ts:14-29`). Zana should adopt Jini's, not promote Tovu's.

**Blocked by the handoff, not by architecture:** identity/authz (`dev-auth.ts` + `features/identity`,
2,578 LOC) — §9 of the handoff records a live `pages.edit_html` privilege bug; promoting now exports
it. `platform/site-dir` (1,433) — "just landed". Both are on Leona's do-not-promote list.

### (c) Genuinely Tovu-specific — Zana writes its own or skips

| Concern | Where | LOC | Zana |
|---|---|---|---|
| **Server-side site rendering** — Liquid + Handlebars sandboxes, page-head contributors, widget/embed substitution | `inbound/public-http/http/site/render.ts` (2,718) + `form-render.ts` + sandboxes | ~4,000 | **Skip entirely.** See §7 |
| Themes | `features/theme` | 9,388 | Skip. Handoff §9: copied-not-inherited, Tovu-specific |
| Static publish / deployments | `features/deployments` 8,521 + `features/source-control` 2,579 | 11,100 | Skip the wrapper; the `@jini-ai/devops/deploy` adapters underneath are reusable |
| Widgets, posts, pages, SEO, comments, newsletter, redirects, forms, taxonomy, analytics | `features/*` | ~27,000 | Skip. This is the CMS product |
| Plugin / agent-plugin runtime | `features/plugins` + `plugin-runtime` + `agent-plugins` | 10,198 | Skip for now. Revisit only if Zana ships third-party extensions |
| Site serving gate, site-evidence, site-inspection, recovery | `features/*` | ~5,000 | Skip |

**A fourth bucket exists and is defined in §7.2: (d) — no prior art in Tovu *or* Jini.** It holds
the app registry (N apps ↔ their sandboxes ↔ their lifecycles ↔ where each one's data lives) and
the generic entity port. Nothing in this three-way split covers them, because Tovu never needed
either.

Rough arithmetic: of Tovu's ~46,000 server LOC, roughly **5,500 is promotable** (§b 1-6),
roughly **3,500 is conditionally promotable** (§b 7-8, unverified overlap), and the remainder is
either CMS product surface or a thin wiring layer over `@jini-ai/cms` that Zana rewrites against
its own domain. The 512 `@jini-ai/cms` imports across `apps/website/src` are what make
`features/*` thin — 58 of them are in `server/inbound` alone.

---

## 3. What `@jini-ai/daemon` and `@jini-ai/http-kit` actually provide

Read from source, not READMEs.

### `@jini-ai/daemon` — the agent run engine. **Not a server host.**

Package description: *"The stateful agent daemon runtime: run lifecycle, durable event-log port,
the tool-execution boundary, agent executor, terminal sessions, and routines."* Dependencies:
`agent-runtime`, `core`, `platform`, `protocol`. **No Express, no HTTP.** 10,343 LOC, of which
`agent-executor.ts` is 3,971 — the driver that spawns an agent CLI subprocess for 23 of 24
registered defs (`create-local-node-daemon.ts:5-8`).

Tovu's usage confirms the shape: 9 non-test import sites, 6 type-only. The three value imports are
`createToolExecutor` (×2) and `createAgentExecutor`/`createInMemoryEventLog`/`createRunLifecycle`
(`agent-daemon-server.ts:65`).

**Right host for Zana's agent runs. Wrong thing to call "the server."**

### `@jini-ai/http-kit` — Express route packs. Right layer, for the agent surface.

11,074 LOC. Real Express (`"express": "^4.21.0"`). Route families with a `defineJsonRoute` /
`mountJsonRoute` adapter, SSE channels, `registerApiBearerAuthMiddleware`,
`registerApiOriginGuardMiddleware`, `installRouteRegistrationGuard`, and `JINI_ROUTE_MANIFEST`.
Larger modules: attachments 975, model-proxy 865, xai 780, connectors 668, memory 593, media 504.

`JINI_ROUTE_MANIFEST` (`route-manifest.ts`) is worth calling out for Zana specifically. Its header
records the exact failure it exists to prevent: *"a proxy shipped without `GET /api/runs` and the
daemon's list endpoint was simply unreachable, 404-ing at the host's own router with nothing to
indicate the host was the cause."* It derives every entry from the route spec objects themselves,
so it cannot drift, and it returns `undefined` — not `[]` — for undeclared families. If Zana builds
a proxy hop (it will, see §4), it reads its allow-list from here.

### `@jini-ai/server` — the answer to "what hosts Zana's server?"

`createLocalNodeDaemon` assembles `@jini-ai/sqlite`'s durable EventLog, `@jini-ai/daemon`'s
RunLifecycle + AgentExecutor, an Express app wrapped in http-kit's route-registration guard and
security middleware, the caller's own `@jini-ai/core` packs, and the daemon-status routes — then
listens and returns `{url, server, stop}`. It also writes a `@jini-ai/sidecar`-backed daemon
registry record once the real port is known, and removes it on `stop()`
(`create-local-node-daemon.ts:1-28`).

Underneath is `composeJiniKernel`, which mounts onto a **caller's own Express app with no second
listener** (`server/src/index.ts:25-28`). Mount order is fixed and documented
(`compose-jini-kernel.ts:14-29`): probe routes → sidecar bearer gate → JSON parser → remaining
gates → `api`-phase routes → **the caller's `onAfterApiRoutes` hook (product HTTP extensions and
pack routes)** → `status` routes last.

That hook is the seam Zana's product API mounts into. `LocalNodeHttpExtension` /
`LocalNodeHttpExtensionContext` are exported for it (`server/src/index.ts:9-15`).

**Recommendation: one process, `createLocalNodeDaemon`, product routes via the HTTP extension
seam.** Zana's server *is* the agent host — there is no separate product runtime that needs
isolating from CLI spawning the way Tovu's does. This also gets the sidecar registry record for
free from day one (§6). Split into two processes only if a concrete isolation requirement appears;
Tovu's stated reason (`agent-daemon-server.ts:1-3`) does not apply to Zana.

---

## 4. The agent-list problem, concretely

Tovu's chain, end to end, all verified:

**1 — The daemon mounts http-kit's route pack.**
`server/inbound/assistant/agent-daemon-server.ts:71-79` value-imports `registerAgentRoutes` (with
`registerRunRoutes`, `registerToolCatalogRoutes`, `registerDelegatedToolRoutes`,
`registerAttachmentRoutes`, `registerComponentCatalogRoutes`, `createDiskAttachmentStore`,
`createFrontendControl`). `http-kit/src/agents.ts:79-82` registers `GET /api/agents` and
`POST /api/agents/rescan`.

**2 — `listAgents` is host-supplied, and the host owns the Node-only part.**
`http-kit/src/agents.ts:9-16` states the DI contract: `listAgents` is injected *"rather than this
module importing `@jini-ai/agent-runtime` directly… The host owns probing, timeouts, caching,
PATH/env policy, and the projection of spawn-only metadata; this transport only serializes the safe
summary."*

Tovu's host implementation is `apps/website/src/assistant/agents.ts` (158 LOC). Line 21 imports
`AGENT_DEFS, resolveAgentLaunch, runtimeSupportsExternalTools` from `@jini-ai/agent-runtime`;
`probeAssistantAgents()` maps each def to an `AgentSummary` — `id`, `name`, `available`,
`supportsCustomModel`, `models`, `modelsSource`, plus a Tovu-only `carriesOwnMemory`. **`bin`,
resolved launch path, argv builders and env never cross HTTP** (`http-kit/src/agents.ts:26-29`).
The file caches; its header records that not caching meant a full 24-def PATH sweep re-running
"dozens of times a minute" against `AssistantDock`'s health poll.

**3 — The product server proxies, gated and enriched.**
`server/runtime/composition/modules/assistant.ts:400-402`:

```
app.use("/api/agents", requireAdminSession(routeDeps));
app.get ("/api/agents",        (req,res,next) => respondWithEnrichedAgentList(req,res,routeDeps).catch(next));
app.post("/api/agents/rescan", (req,res,next) => respondWithEnrichedAgentList(req,res,routeDeps).catch(next));
```

`respondWithEnrichedAgentList` (`assistant.ts:204`) calls `forwardToAgentDaemon`
(`modules/assistant-daemon-client.ts:227`), which stamps `Authorization: Bearer` plus a verified
principal header per request — never captured at module scope, because ES imports evaluate before
`main()` mints the token (`assistant-daemon-client.ts:32-45`). On a parseable 2xx it enriches each
agent with live models; on anything else it relays the daemon's bytes verbatim rather than
attributing the failure to the proxy.

**4 — The browser calls `/api/agents` on the product origin.** No Node built-in reaches the bundle.

### What Zana copies

`Zana/apps/studio/src/data/agents.ts` (57 LOC) hand-mirrors 23 agents. Its own header
(lines 4-27) already diagnoses this correctly and names the missing piece:

> *"the daemon-backed `/api/agents` scan Tovu's `AssistantDock` polls for `runtimeAccess.listAgents`
> has no equivalent here — there is no daemon"*

Two facts make this a small job:

- Studio already imports `ChatPaneAgent` from `@jini-ai/chat/react` (`agents.ts:1`), and http-kit's
  `AgentSummary` (`agents.ts:31-49`) is the wire type that satisfies it. **No type change is
  needed** — only a fetch replacing a literal.
- With `createLocalNodeDaemon`, `/api/agents` is mounted by the preset. Zana supplies a
  `listAgents` that is ~30 lines: the same `AGENT_DEFS.map(...)` projection Tovu wrote, minus
  `carriesOwnMemory`.

Zana does **not** need the proxy hop for Stage 2 — a single-process server serves `/api/agents`
directly. The proxy pattern becomes relevant only if Zana later splits processes, and at that
point `JINI_ROUTE_MANIFEST` supplies the path list.

---

## 5. Zana's current state, and the retirement question

### Measured

| Path | LOC | What it is |
|---|---|---|
| `apps/daemon/src/index.ts` | 89 | A bare `node:http` handler: `/health`, `/capabilities`, `/tools`, `/tools/search`, `POST /call`, plus `GET`/`POST /<resource>` REST convenience |
| `apps/daemon/src/example-app.ts` | 21 | A demo manifest |
| `packages/core` (`@chassis/core`) | 234 | `ports.ts` (`Capability = "db"|"auth"|"storage"|"realtime"`, `DbPort`/`AuthPort`/`StoragePort`/`RealtimePort`), `provider.ts`, `tools.ts`, `manifest.ts`. Zero deps |
| `packages/db` (`@chassis/db`) | 144 | `sqlite.ts`, `actions.ts` |
| `packages/ai` (`@chassis/ai`) | 70 | `gateway.ts`, `meta-tools.ts` (`search_tools` / `call_tool`) |
| **total** | **558** | |

No Express, no auth, no sessions, no migrations, no event log, no run lifecycle. `apps/studio`
declares no server dependency at all; `apps/admin` runs against `src/lib/mock-backend.ts` (809 LOC)
behind an unmodified `api.ts` (3,233 LOC).

### Verdict: retire all three, plus `apps/daemon`. Keep one idea.

| Retire | Replaced by | Ratio |
|---|---|---|
| `@chassis/core` — ToolRegistry, ProviderRegistry, manifest | `@jini-ai/core` (`createToolRegistry`, `Pack`, `Bindings`) | — |
| `@chassis/core` — `Capability` union + provider ports | `@jini-ai/server`'s `CapabilityId` (14 members), `CORE_CAPABILITIES`, `JINI_PROFILES`, `defineJiniFeature`, `resolveFeatureActivation` | 4 → 14, with activation policy |
| `@chassis/db` | `@jini-ai/sqlite` (2,662) for event log + backends; `@jini-ai/cms` (22,022) for the actual content/identity/settings model | 144 → 24,684 |
| `@chassis/ai` | `@jini-ai/daemon` (AgentExecutor, ToolExecutor) + `@jini-ai/agent-runtime` + http-kit's `registerToolCatalogRoutes` | 70 → 10,343 |
| `apps/daemon` | `@jini-ai/server`'s `createLocalNodeDaemon` | 110 → 2,625 |

The retirement is not close. These are prototypes that predate the Jini dependency and are
superseded 50× over by code Zana already symlinks.

**Keep the idea, not the code.** `@chassis/core/ports.ts`'s framing — *"rigid core, flexible edges:
ports are stable; providers swap"* — is exactly open-queue items 1 and 2 (generic entity port,
registration API). `defineJiniFeature` + `CapabilityId` is where that idea lands with real
machinery behind it. Retiring `packages/core` should be recorded as *adopting* its thesis, not
abandoning it — otherwise the next pass re-invents it.

**One thing to check before deleting (UNVERIFIED):** whether anything in `apps/admin` or
`apps/studio` imports `@chassis/*`. Their `package.json` dependency lists show only `@jini-ai/*`
plus React/Tiptap/TanStack, so the coupling appears to be `apps/daemon`-only — but I did not grep
the source trees.

---

## 6. Staged plan

Each stage ends at a URL you can open. No stage depends on a later one.

### Stage 0 — Retire chassis, declare Jini deps *(prep, no URL)*

Delete `packages/{core,db,ai}` and `apps/daemon`. Create `apps/server` with
`@jini-ai/{server,core,daemon,agent-runtime,http-kit,sqlite,cms,protocol}` and `express`,
symlinked into `Jini/packages/*` the way `apps/studio` and `apps/admin` already are.

**Acceptance:** `apps/server` typechecks; no `@chassis/*` specifier remains anywhere in the repo.

### Stage 1 — A real server boots

```ts
const daemon = await createLocalNodeDaemon({ dataDir, /* profile defaults to local-daemon-v1 */ });
```

**Acceptance:** `curl :PORT/health` → 200. `curl :PORT/api/daemon/status` returns the package
version. A sidecar registry record exists under `dataDir` and disappears after `stop()`.

**Why first:** it is one call, and it is the stage that proves the preset does what its source says.
If `createLocalNodeDaemon` does not boot cleanly, everything after it is re-planned — better to
learn that in an afternoon than in week three. It also lands the sidecar registry record, which is
the desktop hook (§8), at zero extra cost.

### Stage 2 — Real agents in Studio

Supply `listAgents` from `AGENT_DEFS` (the projection in `Tovu/apps/website/src/assistant/
agents.ts:66-90` is the reference; cache it, per that file's header). Point Studio's composer at
`GET /api/agents`.

**Acceptance:** `apps/studio/src/data/agents.ts` is **deleted**. The composer's picker shows agents
with truthful `available` — an agent whose CLI is not on PATH shows unavailable. `POST /api/agents/
rescan` flips one after you install its CLI, without a restart.

### Stage 3 — Real runs, real stream

Mount http-kit's run routes (already in `local-daemon-v1`). Replace `apps/studio/src/data/
chatTransport.ts`'s mock with `POST /api/runs` + the SSE event route.

**Acceptance:** typing in Studio's ChatPane spawns a real agent CLI and streams its events —
including `tool_use`/`tool_result` — into the pane. `GET /api/runs` lists it. Cancel works.

This is the first stage that makes Zana a product rather than a shell.

### Stage 4 — Product API replaces the mock backend

Mount Zana's own Express routes through `onAfterApiRoutes` / `LocalNodeHttpExtension`. Back them
with `@jini-ai/cms` (identity, settings, media, entries, content-types) over `@jini-ai/sqlite`.
Copy Tovu's boot-lifecycle convention (`boot-lifecycle.ts`, 158 LOC) rather than inventing one, and
its `core` module ordering rule verbatim: **login registers before the session gate mounts**
(`modules/core.ts:31-46`).

**Acceptance:** `apps/admin` at :5373 runs against the real server with `src/lib/mock-backend.ts`
deleted, and survives a restart — data persists.

Sequence this as one admin vertical at a time; `06-admin-extraction-plan.md` already orders them.

### Stage 5a — One app previews at a URL

Implement `SandboxProviderPort` (`Jini/packages/sandbox/src/core/ports.ts` — import
`@jini-ai/sandbox/core`, there is no `.` export) with a local driver: child-process Vite in a
workspace directory, `getPreview()` returning its URL. `./e2b` is the reference implementation and
`default-vite-react-template.ts` the reference template.

**Acceptance:** an agent run writes a React file; Studio shows the running app in an iframe; saving
again hot-reloads it.

Genuinely small — the port is already specified.

> **5a is a demo, 5b is the product. Don't let 5a's speed set the expectation for 5b.**

### Stage 5b — N apps, keyed, surviving a restart

The fleet manager above the driver: an app registry (app ↔ sandbox ↔ lifecycle ↔ data location),
eviction, a concurrency budget, and crash recovery. Build it by generalizing Tovu's
`daemon-supervisor.ts` (720 LOC) from one child to a keyed pool — its respawn ladder, crash-loop
cap, on-demand `ensureStarted()` cooldown and `terminating` semantics are the decision logic,
already written and already unit-testable.

**Acceptance:** two generated apps preview simultaneously at distinct URLs; killing one respawns it
without touching the other; restarting the server re-attaches or cleanly re-boots both.

**This is the product, and this is where the real schedule risk lives** — see §7.2. It is the one
stage with no Tovu prior art *for the job it is doing*, though `daemon-supervisor.ts` supplies most
of the logic.

### Stage 6 — Deploy

`@jini-ai/devops/deploy` — Cloudflare Pages is the largest and presumably most complete adapter
(1,091 LOC; **UNVERIFIED** — I did not read it).

**Acceptance:** a generated app reaches a public URL.

---

## 7. Where "Zana is Tovu" breaks

**Zana is architecturally the same product as Tovu everywhere except the served artifact — and
that one difference forces a tier Tovu does not have.**

Tovu's server *is* the runtime of the thing it manages. `render.ts` (2,718 LOC) server-renders the
public site in-process from templates the server owns, reading the same SQLite the admin writes.
One process, one database, one origin. That is precisely why Tovu's admin API, public site, and
agent proxy can be one Express app, and why `features/*` is thin wiring over `@jini-ai/cms`.

### 7.1 Degree or kind? Both — on two different axes, and only one of them matters

**Multiplicity is a difference in degree, and Tovu has already partly paved that road.** Tovu
manages one site today but is not architecturally single-site: `platform/site-dir` (1,433 LOC, 15
files), `inbound/admin-http/routes/system/sites.ts` (207), `runtime/composition/
site-switcher-enabled.ts` (26), `workspaceId` threaded through `RouteDeps` (11 occurrences in
`server/routes/types.ts`), and a real `sites/` directory on disk holding `tovu-com`. Zana at N apps
is walking a road Tovu has begun. Degree. Not the problem.

**The difference in kind is on a different axis: what the managed artifact *is*.**

- Tovu's artifact is **data its own code interprets**. `render.ts` reads rows and templates and
  emits HTML in-process. **The server is the runtime.**
- Zana's artifact is **a program Zana's code executes** — a Node process with an npm dependency
  tree, running somewhere Zana does not control the inside of. **The server is not the runtime. It
  is a supervisor.**

That flips the server's primary job from *rendering* to *orchestrating*. A renderer is a pure
function of state. An orchestrator owns process lifecycles, crash recovery, resource budgets,
eviction, and a trust boundary. Different discipline, different failure modes — and no amount of
Tovu gives you the second one, because Tovu never needed it.

The trust boundaries make it concrete:

| | Tovu | Zana |
|---|---|---|
| browser → server | yes | yes |
| server → executed artifact | **none — it renders in-process** | **LLM-authored code, arbitrary npm deps, adversarial by default** |
| admin → managed data | same DB, same process | **owned by the sandbox, schema invented at generation time** |

### 7.2 What this changes about the plan

**Bucket (a) grows, and the growth is the product.** `@jini-ai/sandbox` moves from a Stage-5
nice-to-have to the **core product tier**, alongside `@jini-ai/platform` (process exec and
lifecycle, filesystem containment, HTTP readiness polling, toolchain discovery) — load-bearing
rather than incidental.

**Bucket (b) re-ranks, and its top item is right for a reason I did not give it.** I ranked
`daemon-supervisor.ts` (+ `agent-daemon-port.ts`, 720 LOC) #1 as the way to supervise *one* agent
daemon. Under the many-apps reading it is the prototype for supervising **N sandboxes**: spawn with
process-group detachment, automatic respawn, a backoff ladder, a crash-loop cap, on-demand
`ensureStarted()` with a cooldown floor against respawn storms, and the `terminating`-vs-cap-tripped
distinction that decides whether a manual restart is allowed. That is a fleet manager's decision
logic, already written, already deliberately unit-testable (its header records that the split from
`index.ts` was done so it could be tested at all). It needs generalizing from one child to a keyed
pool. **This is now the single highest-value thing in Tovu's server for Zana — worth more than I
ranked it in §2.**

**Bucket (c) grows.** `dev-auth.ts` + `features/identity` move from "blocked by a live bug" to
"also the wrong shape": one cookie, one origin, one workspace.

**A fourth bucket is now necessary.**

> **(d) No prior art in Tovu *or* Jini — Zana invents it.**
> - The **app registry**: N apps ↔ their sandboxes ↔ their lifecycles ↔ where each one's data lives,
>   surviving a server restart.
> - The **generic entity port**: reading a generated app's data through the admin (open-queue item 1).

**Does the staging survive? Stages 0-4 unchanged.** They are the parts that genuinely are
Tovu-shaped — host, agents, runs, admin API over `@jini-ai/cms`. Nothing in this section touches
them, and they remain the right order.

**Stage 5 splits.** It is not "implement a local `SandboxProviderPort` driver" (a day). It is that
plus the fleet manager above it. Recommend:

- **5a — one app previews at a URL.** A local child-process driver behind `SandboxProviderPort`.
  Acceptance as originally written: agent writes a file, Studio shows the running app, saving
  hot-reloads it. This is a demo, and it is genuinely a day or two.
- **5b — N apps, keyed, surviving a server restart, with eviction and a concurrency budget.**
  Built by generalizing `daemon-supervisor.ts` to a keyed pool. **This is the product**, and it is
  where the real schedule risk lives.

Do not let 5a's speed set the expectation for 5b.

### 7.3 Does `@jini-ai/sandbox` close the gap?

**It closes the execution half completely and the management half not at all.** Verified against
`Jini/packages/sandbox/src/core/ports.ts`.

**Closed — per-sandbox execution.** `SandboxSession` (`ports.ts:145-215`) is `mountFiles`,
`readFile`, `listFiles`, `runCommand`, `installDependencies`, `startProcess`, **`getPreview()`**,
`onFileChange`, `teardown`. That is the entire execution surface Zana needs per app, already
specified, with a Firecracker driver and a Vite/React template behind it. Nothing to invent.

**Not closed — the fleet.** The *entire* provider interface is:

```ts
export interface SandboxProviderPort {
  boot(options?: BootOptions): Promise<SandboxSession>;   // ports.ts:235-237
}
```

with `BootOptions = { template?: string }` (`ports.ts:223-226`). A single-session factory. No id, no
registry, no pool, no lookup, no eviction, no concurrency budget, no persistence of app↔sandbox
mapping across a restart. Deliberately so: its own doc says provider-specific options *"belong on
each adapter's own constructor or options type, not here — folding them in would make `core`
describe backends it can't see."*

**Also not closed — the data question, and this is the strongest signal in the analysis.** The
sandbox port gives **file and process** access (`readFile`, `listFiles`, `runCommand`). It is not a
**data** port. The admin rendering a generated app's `Recipe` rows gets nothing from
`@jini-ai/sandbox`.

That is **the same wall the ports spike hit from the opposite direction.** The spike (handoff §4)
approached from the UI: 18 fixed-shape platform capabilities, none generic, `Recipe` with nowhere to
go. This analysis approached from the server: Tovu's content model *is* its port, which is why Tovu
never needed a generic one, and the sandbox port stops at the process boundary. **Two independent
investigations, starting from different ends of the system, arrive at the same missing abstraction.**

Convergence of that kind is worth more than either finding alone. It is the argument that bucket (d)
is not a gap in the plan but **the real work** — and that no further reading of Tovu or Jini will
close it, because neither codebase contains it.

**So: `@jini-ai/sandbox` is the driver. Zana writes the fleet manager.** But the fleet manager is
*not* from scratch — it is `daemon-supervisor.ts` generalized from one child to a keyed pool. Prior
art exists, in bucket (b), for a job it was not written for. That is the useful shape of the answer:
**genuinely new architecture, but not a genuinely blank page.**

**On isolation — this is a decision to take now, not an observation.**

> **DECISION (recommended, Stage 5a): adopt `SandboxProviderPort` as the seam from the first line of
> preview code, even though the first driver will be an unisolated local child process.**

The received wisdom — all three competitors built isolation first because you cannot bolt it on
later — is true but imprecise, and the imprecision matters here. **What cannot be retrofitted is the
*port*, not the *driver*.** A codebase that reached preview processes directly, everywhere, has to
be rewritten to gain isolation. A codebase that went through `SandboxProviderPort` from the start
swaps a local child-process driver for `./e2b`'s Firecracker microVMs — the same isolation class
Replit uses (handoff §5) — **without a single caller changing.**

So the expensive thing is cheap right now and expensive later, which makes this a decision with a
deadline rather than a preference. Take the port at 5a. Ship the unisolated driver behind it. The
isolation upgrade then costs one adapter, at whatever point hosted execution actually arrives.

**One trap.** `@jini-ai/sandbox` has **no `.` export** — import `@jini-ai/sandbox/core`. Its own
doc: *"A root barrel that re-exported both this module and an adapter would make every consumer
load that adapter regardless of which subpath they asked for, because Node does not tree-shake.
Omitting `.` is the enforcement mechanism, not a stylistic choice."*

### 7.4 The bottom line on "Zana is Tovu"

Adopt Tovu's shape with confidence for HTTP, boot, supervision, auth, admin API and deploy — that
is most of §2b and it is all real. But **do not let "Zana is Tovu" become an argument that bucket
(d) is a small remaining gap.** It is the one genuinely new thing in the product, and it is the
reason for the differentiating bet in the first place. Every additional Tovu pattern Zana adopts is
free, and none of them moves it. Budget it as new design work with its own ADR, not as a port.

### 7.5 Also load-bearing — easy to lose in a summary

1. **`composeJiniKernel`'s `onAfterApiRoutes` hook.** Without it, "use `createLocalNodeDaemon`"
   reads as an all-or-nothing preset. It is the documented seam Zana's own product routes mount
   into, after the `api`-phase routes and before `status`
   (`Jini/packages/server/src/compose-jini-kernel.ts:14-29`), with `LocalNodeHttpExtension` exported
   for it. This is what makes the Stage-1 recommendation usable at Stage 4.
2. **`modules/core.ts:31-46` — login registers *before* the `/api/admin` gate mounts.** Express
   matches in registration order; get this wrong and it is total lockout with no recovery path.
   Free to inherit, expensive to rediscover.
3. **`JINI_ROUTE_MANIFEST` exists because a hand-copied proxy list already failed once** — *"a proxy
   shipped without `GET /api/runs` and the daemon's list endpoint was simply unreachable, 404-ing at
   the host's own router with nothing to indicate the host was the cause"*
   (`http-kit/src/route-manifest.ts:6-14`). Read the allow-list from there the moment Zana proxies
   anything.
4. **Cache the agent probe.** Tovu's `assistant/agents.ts` header records that not caching meant a
   full 24-def PATH sweep re-running "dozens of times a minute" against a health poll.
5. **Tovu's reason for two processes does not transfer to Zana — but a different reason now does.**
   Tovu split because *"Tovu does not spawn coding-agent CLIs itself"* (`agent-daemon-server.ts:1-3`);
   Zana's server is the agent host, so that rationale is absent (§3). Sandbox supervision is a real
   and separate reason to split later. **Do not cite Tovu's rationale for Zana's split** — it would
   be the right decision for the wrong reason, and the wrong reason would put the boundary in the
   wrong place.

---

## 8. Not painting the desktop app into a corner

Three properties, all free if taken at Stage 1, all expensive to retrofit:

1. **Bind loopback, allocate the port, publish it.** `createLocalNodeDaemon` already binds
   `127.0.0.1` by default, resolves the real bound port after `listening`, and writes a
   `@jini-ai/sidecar` registry record under `dataDir`, removing it on `stop()`
   (`create-local-node-daemon.ts:24-27`). A desktop shell then discovers the server the same way
   `@jini-ai/cli` does (`Jini/packages/cli/src/local-daemon-discovery.ts`). **Do not hardcode a
   port.**

2. **Never assume `process.cwd()`.** Tovu's `index.ts:34-37` resolves its cert pair from
   `import.meta.dirname`, with a comment naming "the daemon-cwd trap already documented elsewhere
   in this codebase." A sidecar is launched from the shell's cwd, not the server's. Same for
   `dataDir`: take it as config, resolve it through `@jini-ai/desktop-host`'s `paths.ts` when
   hosted.

3. **Graceful shutdown on a request, not only on a signal.** `@jini-ai/desktop-host`'s
   `sidecar.ts:41-45` shuts a child down via a caller-supplied `requestShutdown()` with a signal
   kill as fallback. http-kit's `daemonShutdownRoute` / `registerDaemonStatusRoutes` provide both
   halves. Keep the `daemon:control` capability available even if unmounted at first.

One thing to carry forward from Tovu regardless of shell: `index.ts:39-120`'s parent watchdog and
`daemon-supervisor.ts`'s respawn policy. Between them they close both orphan directions — the child
outliving a dead parent, and the parent losing a child that died. Whichever Zana process ends up
supervising which, that pair of problems is real and Tovu has already paid to learn it.

---

## 9. Handoff contract

**Inputs used.** `Tovu/apps/website/src/**` (read-only; entry point, `server/runtime/composition/
{app,deps}.ts`, `modules/{types,core,menus,assistant,assistant-daemon-client}.ts`,
`runtime/lifecycle/{boot-lifecycle,daemon-supervisor}.ts`, `runtime/boot/bootstrap.ts`,
`inbound/assistant/agent-daemon-server.ts`, `inbound/admin-http/admin-static.ts`,
`inbound/public-http/http/site/render.ts`, `assistant/agents.ts`, `cli/commands/serve.ts`, plus
LOC/import censuses); `Tovu/package.json`; `Jini/packages/{http-kit,server,daemon,sidecar,
desktop-host,sandbox,cms,core,sqlite,devops,cli}`; `Zana/apps/{daemon,studio,admin}`,
`Zana/packages/{core,db,ai}`; `00-SESSION-HANDOFF.md`.

**Risks.** (1) Bucket (d) — the app registry and the generic entity port — is new design work with
no prior art in Tovu or Jini (§7.2/§7.3). (2) Stage 5b, not 5a, is where the schedule risk sits;
5a's speed is misleading. (3) Adopting `@jini-ai/server` means being its second real consumer
after `@jini-ai/cli`; expect to file bugs. (4) Cross-origin/session policy is undecided, and
Zana has three origins plus a sandbox where Tovu has one.

**Unverified, flagged rather than filled.**
- Overlap between `platform/{oauth,mail,http}` and `@jini-ai/{integrations,platform}`.
- Completeness of `@jini-ai/devops/deploy`'s Cloudflare adapter.
- Whether `apps/admin`/`apps/studio` source imports `@chassis/*` (their manifests do not).
- Behaviour of `createLocalNodeDaemon` at runtime. Read, not run — no installs or test suites this
  pass, per dispatch constraints. **Stage 1 exists to verify it.**

**Suggested next assignee.** Programmer, for Stages 0-2 (they are one afternoon together, and
Stage 2's acceptance — deleting `data/agents.ts` — closes open-queue item 5). Software Architect
returns for Stage 4's session/origin decision and for the generic entity port, which needs its own
ADR and should not be folded into this plan.
