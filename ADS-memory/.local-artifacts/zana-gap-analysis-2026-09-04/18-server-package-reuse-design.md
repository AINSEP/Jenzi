# 18 — Making `@jini-ai/server` Reusable by Both Zana and Tovu

- **Agent:** Software Architect (Consensus disabled — dispatched subagent)
- **Date:** 2026-09-05
- **Status:** Design only. **No code was written in Jini or Tovu.** This file is the sole artifact produced.
- **Repos read (read-only):** `/Users/la/Programming/Jini`, `/Users/la/Programming/Tovu`, `/Users/la/Programming/Zana`

---

## 0. Evidence posture

Every claim below cites `file:line` against source read in this session. Where a claim comes from a
module header or code comment, it was re-derived from the surrounding source before being repeated —
this stack has a documented history of confidently wrong comments, and one path assertion in Tovu's
own daemon header is already stale (see §2.5).

Rows marked **UNKNOWN** are things I could not ground. There are three of them. They are left as
unknowns rather than guessed.

---

## 1. What the two sides actually are

### 1.1 Jini's `packages/server` — already core + preset internally

| Module | LOC | What it is |
|---|---|---|
| `compose-jini-kernel.ts` | 373 | **The composition core.** Mounts onto a caller-supplied Express app. Never opens a listener (`compose-jini-kernel.ts:113` — "Always caller-supplied — this function never opens a listener"). |
| `create-local-node-daemon.ts` | 470 | **A host preset** — a listener/discovery wrapper over the core. Holds the stack's only `.listen()` (`create-local-node-daemon.ts:411`). |
| `builtin-features.ts` | 787 | The feature catalog: 19 features, each a `{provides, requires, phase, compose}` record. |
| `feature.ts` / `feature-activation.ts` | 231 / 207 | Capability vocabulary (14 ids) + two immutable profiles + the pure activation resolver. |
| `kernel-base.ts` | 175 | Event log, run lifecycle, byte journal, `AgentExecutor`, `ToolRegistry`, `ToolExecutor`, sqlite handle. |
| `host-bootstrap.ts` | 189 | `normalizeDaemonBindHost`, `closeHttpServer`, `installGracefulShutdown`. CLI-shape-agnostic. |

The dispatch's framing — "is one package right, or does this split into a core plus two thin host
presets?" — is answered partly by the code as it stands: **the split already exists.** What does not
exist is the plumbing between the two halves. Nine of the eleven `(c)` gaps in §2 are literally
*"a field `composeJiniKernel` already accepts that `createLocalNodeDaemon` does not forward."*

The clearest single instance: `JiniKernelSecurity` (`compose-jini-kernel.ts:67-110`) is a three-arm
discriminated union whose `sidecar-strict` arm is described as being for *"a daemon whose threat
model is another process running as the same OS user"* — verbatim Tovu's threat model
(`agent-daemon-server.ts:39-51`). A repo-wide grep across `packages/*/src` finds `sidecar-strict`
**only inside `compose-jini-kernel.ts` itself** (lines 18, 22, 95, 204, 284, 288, 300). It has zero
production consumers. It is a correctly-drawn boundary that was never wired to the preset.

### 1.2 Tovu's `agent-daemon-server.ts` — 1,155 lines, hand-assembled

Confirmed: **Tovu has no `@jini-ai/server` dependency at all.** `/Users/la/Programming/Tovu/package.json:88-100`
lists eleven `@jini-ai/*` packages; `server` is not among them, and no `.ts`/`.tsx` file under
`apps/website/src` imports it.

Its assembly order (`agent-daemon-server.ts`):

```
188/229  startParentWatchdog()                      257  installUnhandledRejectionGuard()
326      routeDeps (sqlite or memory)               329  createInMemoryEventLog / createRunLifecycle
363      installFirstPartyToolContributors()        365  createToolRegistry + host registrations
390      createFrontendControl                      448  createAssistantToolExecutor (decorated)
496      createAgentExecutor (custom options)       586  onStarted: RunStartHandler
817      express()                                  825  bearer gate (FIRST app.use)
834      express.json({limit:'6mb'})                843  requireRunOwnership middleware
844      owned GET /api/runs (shadows http-kit)     846  registerRunRoutes
851      registerAgentRoutes                        855  registerDelegatedToolRoutes
867/874  MCP-UI + A2UI routes                       881  frontendControl.httpExtension
--- async start() ---
975      attachFederatedMcpTools                    1024 installed agent-plugin tools
1047     installed skill tools                      1071 plugin-capability tools
1095     registerToolCatalogRoutes (snapshot)       1110 registerComponentCatalogRoutes
1117     createDiskAttachmentStore (await)          1124 registerAttachmentRoutes
1126     app.listen(port, '127.0.0.1')              1144 server.on('error') → exit codes
```

---

## 2. Gap table

Legend: **(a)** preset already supports it · **(b)** reachable through an existing seam ·
**(c)** needs a new seam · **(d)** Tovu-specific, stays out.

### 2.1 Process & boot lifecycle

| # | Tovu behaviour | Evidence | Class | Notes |
|---|---|---|---|---|
| 1 | Parent-pid watchdog (`TOVU_PARENT_PID`, 3s `kill(pid,0)` poll, self-exit on `ESRCH`) | `agent-daemon-server.ts:188-229` | **(d)** | Purely a supervisor contract between Tovu's two processes. Could become a `host-bootstrap.ts` utility later; nothing about it needs the kernel. |
| 2 | `installUnhandledRejectionGuard()` | `:257` | **(d)** | Process-global policy. `installGracefulShutdown`'s own doc argues a library must not seize process-global handling unilaterally (`host-bootstrap.ts:110-119`). Same argument applies. |
| 3 | `EADDRINUSE` → distinct exit code, other bind errors → 1 | `:1144-1152` | **(a)** | `createLocalNodeDaemon` rejects with the raw error (`create-local-node-daemon.ts:249-252`, `:417`). The host catches and maps the code itself — same three lines Tovu has today. |
| 4 | Bind `127.0.0.1`, port from `JINI_AGENT_DAEMON_PORT ?? 4319` | `:146`, `:1126` | **(a)** | `host` / `port` config fields (`create-local-node-daemon.ts:132-134`). |
| 5 | No discovery-record file | — | **(a)** | `discoveryFile: false` (`create-local-node-daemon.ts:180-186`). |
| 6 | *No graceful stop path at all* — Tovu relies on being killed | (absence; only `process.exit` paths exist) | **(a)** | Adopting the preset **adds** `daemon.stop()` (`create-local-node-daemon.ts:218-224`) plus optional `installGracefulShutdown`. Strict improvement. |

### 2.2 Storage

| # | Tovu behaviour | Evidence | Class | Notes |
|---|---|---|---|---|
| 7 | In-memory event log — runs are ephemeral | `:329-330` | **(c)** | `composeJiniKernel` supports `storage: {kind:'memory'}` (`kernel-base.ts:35-41`), but `createLocalNodeDaemon` **hardcodes** `storage: { kind: 'sqlite', dataDir }` at `create-local-node-daemon.ts:302`. Needs a `storage?` passthrough. **Coupled constraint:** memory storage makes `daemonDb`/`toolCatalog`/`xai` throw via `requireSqlite` (`builtin-features.ts:345-353`), and `local-daemon-v1` activates all three by default — so Tovu must *also* disable them (see #11 in §3). |
| 8 | Second connection to Tovu's **own** `content.db` for the audit sink | `:441-447`; WAL + `busy_timeout=5000` verified at `platform/db/sqlite/content-db.ts:77,82` | **(d)** | Host-owned, unrelated to Jini's `events.db`. The pattern is already precedented inside the kernel itself, which opens a second handle to its own `events.db` for the same WAL reason (`kernel-base.ts:130-133`). |

### 2.3 Security & middleware order

| # | Tovu behaviour | Evidence | Class | Notes |
|---|---|---|---|---|
| 9 | Global bearer gate as the **first** `app.use`, before `express.json()`; exact match; no loopback exemption; 503 when the env var is unset; `exemptPaths: ['/api/delegated-tool-calls']` | `:825` | **(c)** on the preset, **(a)** on the kernel | `requireStrictBearerToken` (`http-kit/src/api-security-middleware.ts`) is a **semantic match, clause for clause**: exempt-path set, 503 `API_TOKEN_NOT_CONFIGURED` on unset, 401 on mismatch, timing-safe compare, and an explicit *"Deliberately no loopback/peer-address exemption"* comment. `composeJiniKernel` mounts it before the body parser (`compose-jini-kernel.ts:284-296`). But `createLocalNodeDaemon:309-316` hardcodes `mode: 'jini-local'` with no seam. **One difference to accept:** the strict gate mounts *after* `mountPhase('probe')` (`:280`), so `/api/health` stays unauthenticated by design (`compose-jini-kernel.ts:100-101`); Tovu's gate covers everything. |
| 10 | No origin guard | (absence) | **(a)** | Adopting `sidecar-strict` *adds* `registerApiOriginGuardMiddleware`. Verified non-breaking for Tovu: the guard short-circuits `next()` when `Origin` is absent or empty (`http-kit/src/api-security-middleware.ts`, first branch of the `/api` handler). Every caller Tovu's daemon has is server-to-server (`fetch` from the proxy) or a spawned subprocess — none sends `Origin`. |
| 11 | `app.use('/api/runs/:runId', requireRunOwnership(runOwners))` and `app.get('/api/runs', createOwnedRunListHandler(...))` mounted **before** `registerRunRoutes`, relying on Express first-match-wins to shadow http-kit's unscoped list route | `:843-846` | **(c)** | There is **no before-api hook**. `composeJiniKernel` exposes only `onAfterApiRoutes` (`compose-jini-kernel.ts:141`, called at `:326`), and the preset forwards it at `create-local-node-daemon.ts:356`. "After" is structurally too late for a shadow. This is the single most load-bearing missing seam. |
| 12 | `/api/delegated-tool-calls` exempt from the gate | `:825`, module doc `:52-58` | **(a)** | `security.exemptPaths` (`compose-jini-kernel.ts:104-110`) — once #9 is plumbed. |
| 13 | `resolvePrincipal` per delegated call: fail-closed on untracked `runId`, read-only attenuation | `:811-816` | **(a)** | `resolveDelegatedPrincipal` config field already exists (`create-local-node-daemon.ts:186`) and reaches the feature at `builtin-features.ts:583`. |
| 14 | `express.json({ limit: '6mb' })` — needed for `admin.capture_screenshot`'s base64 JPEG | `:834` | **(c)** | `composeJiniKernel` offers only `installJsonBodyParser?: boolean` (`:133`, applied at `:298`) — on/off, default limit. Turning it off leaves the host nowhere to mount its own: the only slot is between the strict gate (`:288`) and the origin guard (`:300`), and no hook exists there. Pre-mounting on the app before `composeJiniKernel` would put the parser *ahead of* the bearer gate, destroying the "an unauthenticated caller's body is never parsed" invariant that is the whole reason for that ordering. |

### 2.4 Run lifecycle & agent execution

| # | Tovu behaviour | Evidence | Class | Notes |
|---|---|---|---|---|
| 15 | Custom `RunStartHandler` doing 12 things (contextRef decode + principal, `<<SUBAGENT_DISPATCH>>` prefix, owner recording, live-run tracking, attachment claim, capability-manifest prefix, plugin prompt prefix, session resume, frontend bind, instructions refresh, executor drive) | `:586-800` | **(a)** | `onRunStarted` exists (`create-local-node-daemon.ts:141-143`) and takes precedence over `resolveRunInput` (`builtin-features.ts:325-334`). Everything it closes over is host-owned. |
| 16 | `createAgentExecutor({ lifecycle, mcpJsonInjection: resolveMcpJsonInjection(daemonUrl), promptAugmenter })` | `:496-500` | **(c)** | `composeJiniKernel` accepts `agentExecutor?: Omit<Parameters<typeof createAgentExecutor>[0], 'lifecycle'\|'journal'\|'classifyFailure'>` (`:129` → `kernel-base.ts:76,144`). `createLocalNodeDaemon` **does not forward it** — no such field on `CreateLocalNodeDaemonConfig` (`:120-213`) and no `agentExecutor` key in its `composeJiniKernel` call (`:299-364`). Purely additive to add. **Behaviour delta to disclose:** the kernel's executor also wires `journal` and `classifyFailure` (`kernel-base.ts:144-149`), which Tovu's omits — adopting it adds byte-journalling and retry classification. Likely an improvement; still a change. |
| 17 | `onStarted` needs the `AgentExecutor` and the `ToolRegistry` | `:496`, `:855` | **(c)** | `LocalNodeDaemon` returns only `{url, server, stop, activeFeatures}` (`create-local-node-daemon.ts:215-227`), and `LocalNodeHttpExtensionContext` gives only `{adapter, lifecycle, dataDir}` (`:114-118`). Neither the executor, the registry, nor the tool executor is reachable by the host. |
| 18 | `lifecycle.rehydrate()` fire-and-forget | `:331-333` | **(a)** | The kernel awaits it and fails the boot on error (`kernel-base.ts:139`). Stricter. |

### 2.5 Tools

| # | Tovu behaviour | Evidence | Class | Notes |
|---|---|---|---|---|
| 19 | **Decorated `ToolExecutor`:** `withToolFailureRecovery(withToolAttemptAudit(withReadOnlyToolConstraint(createToolExecutor({registry}))))` | `:448`; stack at `apps/website/src/assistant/tool-executor-stack.ts` | **(c)** | `createJiniKernelBase` builds a bare `createToolExecutor({ registry })` at `kernel-base.ts:156`, and `CreateJiniKernelBaseOptions` (`:74-77`) has only `storage` and `agentExecutor`. The `delegatedToolCalls`, `daemonDb`, and `terminal` features all wire `kernel.toolExecutor` directly (`builtin-features.ts:474, 504, 569`). **There is no interposition point anywhere.** This is the highest-consequence gap — see §7. |
| 20 | Host tool registrations built from Tovu's own registry contributors | `:363-371` | **(a)** | `toolRegistrations` config field (`create-local-node-daemon.ts:171-178`), registered after feature tools and before caller-pack tools (`compose-jini-kernel.ts:268-271`). |
| 21 | **Async** tool contributions that must land *before* the catalog snapshot: MCP federation, agent-plugin tools, skill tools, plugin-capability tools — all `await`ed | `:975, 1024, 1047, 1071`, all before `:1095` | **(c)** | `FeatureComposition.afterTools?: () => void` is **synchronous** (`feature.ts:140-147`) and is invoked synchronously mid-composition (`compose-jini-kernel.ts:277`). There is no async host-contribution phase between "features registered their tools" and "the catalog snapshots the registry". Tovu's own header records finding exactly this half-wired state on 2026-07-30 (`:1017-1021`) — a tool registered after the snapshot is executable but invisible to `search_tools`. |
| 22 | Tool catalog backed by an in-memory BM25 index (`buildToolCatalogQuery(registry)`), wrapped in `withToolCatalogAudit` | `:1095-1108` | **(c)** | Jini's `toolCatalog` feature reseeds a **sqlite FTS** table instead (`builtin-features.ts:513-551`) and `requireSqlite`s. Two conflicts: it needs sqlite storage (against #7), and its `catalog` deps are constructed internally with no override. Either add a `featureOptions.toolCatalog.catalog` override, or Tovu keeps its own mount and disables the feature. |
| 23 | `installFirstPartyToolContributors()` module-scope side effect ordering | `:363` | **(d)** | Host-side; runs before `toolRegistrations` are built. |

### 2.6 Routes

| # | Tovu behaviour | Evidence | Class | Notes |
|---|---|---|---|---|
| 24 | `registerRunRoutes(app, {lifecycle, onStarted}, adapter)` | `:846` | **(a)** | `runs` feature (`builtin-features.ts:321-354`). |
| 25 | `registerAgentRoutes(app, {listAgents: listAssistantAgents, rescanAgents: rescanAssistantAgents})` | `:851` | **(c)** | The `agents` feature's only seam is `detector: () => Promise<readonly DetectedAgent[]>` (`create-local-node-daemon.ts:139`, `builtin-features.ts:364`), whose result is then filtered by `isExecutableDetectedAgent` and projected by `projectDetectedAgent` — a **fixed field set** (`builtin-features.ts` `projectDetectedAgent` body). Tovu's summaries are `AgentSummary & {carriesOwnMemory}` (`apps/website/src/assistant/agents.ts:33-43`) and also carry `supportsTools` (`:76-80`). Both fields are dropped by the projection. `apps/admin/src/lib/assistant-transport.ts` reads `carriesOwnMemory` to decide whether to resend the transcript — losing it is a live behaviour regression, not a cosmetic one. Needs a `listAgents`/`rescanAgents` passthrough at the `AgentsHttpDeps` level. |
| 26 | `registerDelegatedToolRoutes(app, {lifecycle, toolExecutor, resolvePrincipal, toolRegistry})` | `:855` | **(a)** except the executor | Feature wires all four (`builtin-features.ts:556-590`). The `toolExecutor` argument is the one that is wrong without #19. |
| 27 | `registerMcpUiToolCallsRoute`, `registerA2uiActionsRoute`, `registerFederationAdmissionsRoute` | `:867, 874, 1003` | **(c)** (nearly (b)) | Mountable via `httpExtensions` (`create-local-node-daemon.ts:164-168`) — but `registerMcpUiToolCallsRoute` needs `toolExecutor`, which the extension context does not carry (`:114-118`). See #17. |
| 28 | `frontendControl.httpExtension(app, {adapter})` + `frontendControl.toolRegistrations` + `frontendControl.bindOnStarted` | `:390-440, 881`, and inside `onStarted` at `:684` | **(a)** | `createFrontendControl`'s own doc names this exact integration: *"Pass in `createLocalNodeDaemon`'s `httpExtensions`"* / *"One gated tool per capability. Pass in `toolRegistrations`"* / the `bindOnStarted` composition example (`http-kit/src/frontend-control.ts:103-127`). Three existing config fields, zero changes. **Note:** do **not** use Jini's `frontendSessions` feature instead (`builtin-features.ts:726-740`) — it is a second, competing path whose `ui:session` capability no shipped profile grants (`feature.ts:JINI_PROFILES`). |
| 29 | `registerComponentCatalogRoutes(app, {catalog: buildComponentCatalogQuery()})` | `:1110` | **(b)** | No `componentCatalog` feature exists in the built-in catalog (19 ids; none matches). But the call needs only `app` + `adapter`, both of which `httpExtensions` supplies. |
| 30 | `attachmentStore = await createDiskAttachmentStore(...)` then `registerAttachmentRoutes` | `:1117, 1124` | **(b)** | No `attachments` feature exists either, and `httpExtensions` runs synchronously (`create-local-node-daemon.ts:356-359`). Workable as-is: the host `await`s `createDiskAttachmentStore` *before* calling `createLocalNodeDaemon` and closes over the resolved store in both the extension and `onRunStarted`. That is strictly safer than Tovu's current shape, which assigns into a module-scope `let` and defends against the unreachable-`undefined` case at `:539-546`. |
| 31 | Overall mount order (gate → parser → ownership → runs → … → async registrars → catalog → attachments → listen) | `:825-1126` | **(c)** | Follows from #11, #14, #21. Under the preset the host controls only two positions (`httpExtensions`, and whatever runs before the call); Tovu needs three. |

### 2.7 Genuinely Tovu-specific — should stay out

`routeDeps` / `createSqliteRouteDepsForWorkspace` (`:326`) · `magicLinkPerEmailLimiter` (`:346`) ·
`surfaceExchanges` (`:356`) · `customInstructionsCache` (`:458`) · the system overlay,
bash-prohibition gate, and capability-manifest prefix (`:293, 478-495`) · `externalMcpOAuth` and the
federation vendor presets (`:937-970`) · `agentSessions` resume, `liveRunTracker`, `runOwners`,
`principalByRunId` (`:505-522`) · `TOVU_AGENT_CWD ?? process.cwd()` (`:769`) ·
`ATTACHMENT_UPLOAD_DIRECTORY` (`:283`).

All of these live inside host closures — `onRunStarted`, `httpExtensions`, `toolRegistrations`,
`resolveDelegatedPrincipal` — and none of them should ever become a `@jini-ai/server` concern.

### 2.8 Verification of the four couplings named in Tovu's own file header

| Header claim (`agent-daemon-server.ts:1-59`) | Verdict |
|---|---|
| Opens a second connection to the **same** sqlite file Tovu's main process uses, relying on WAL | **Confirmed.** `:441-447` opens `openContentDb(defaultContentDbPath())`; `platform/db/sqlite/content-db.ts:77` sets `journal_mode = WAL`, `:82` sets `busy_timeout = 5000`. The daemon actually opens *two* handles to it (this one plus `routeDeps`' own at `:326`). |
| `index.ts` spawns it only after boot/migrations, to avoid a first-boot schema race | **Confirmed.** `apps/website/src/index.ts:304` `runBootGateOrExit()` → `:311` `runBootLifecycle(...)` → spawn deferred into `app.listen`'s callback at `:336`, behind `Promise.all([...8 readiness promises])` at `:359-371`. The header's stated reason is also corroborated by a recorded live defect (duplicate `core.execution.mode` rows, `index.ts:348-358`). |
| `TOVU_DB=memory` gives it its own disconnected in-memory store | **Confirmed.** `:326-327` — `process.env.TOVU_DB === "memory" ? createRouteDeps() : createSqliteRouteDepsForWorkspace(...)`. Same branch on the audit sink at `:441-444`. |
| Tool execution could not split into Tovu's process because `DelegatedToolBridge` calls `lifecycle.emit()` into the run's event log the browser's SSE watches | **Consistent with everything I read, but not independently verified** — I did not open `@jini-ai/daemon`'s `DelegatedToolBridge`. The architectural consequence is corroborated from the other end: `registerDelegatedToolRoutes` is given the daemon's own `lifecycle` (`:855`), and the proxy explicitly does not mount that path (`server/runtime/composition/modules/assistant.ts:13-17`). Marked **partially verified**. |

**One stale claim found.** The header (`:11`) and several comments cite
`src/server/modules/assistant.ts`. That path does not exist; the proxy is at
`apps/website/src/server/runtime/composition/modules/assistant.ts`. Path drift only — the described
behaviour matches the file at its real location. Similar drift in `inbound/assistant/index.ts:9-11`
and `index.ts:406-412`, which cite `src/assistant/agent-daemon-server.ts` and
`src/assistant/daemon-supervisor.ts`.

---

## 3. Proposed changes to `@jini-ai/server`

All additive unless flagged. Zana's call site (`apps/server/src/main.ts:145`) passes
`{dataDir, packs, port, resolveRunInput}` and must continue to behave identically.

### 3.1 `CreateLocalNodeDaemonConfig` — six new optional fields

```ts
export interface CreateLocalNodeDaemonConfig<Packs, BoundIds> {
  // ... existing fields unchanged ...

  /**
   * Durable-state backing. Defaults to `{ kind: 'sqlite', dataDir }` — byte-for-byte the historical
   * behaviour. `{ kind: 'memory' }` requires disabling `daemonDb`/`toolCatalog`/`xai`, which
   * `requireSqlite` otherwise fails on at boot.
   */
  storage?: JiniKernelStorage;

  /**
   * How `/api` is guarded. Defaults to the historical `jini-local` bearer + origin pair.
   * `'sidecar-strict'` is the same-OS-user threat model: every `/api` request must carry the token,
   * including a loopback one, and an unset token fails closed with 503.
   */
  security?:
    | { mode: 'jini-local'; apiToken?: { tokenEnvVar?: string; disableEnvVar?: string } }
    | { mode: 'sidecar-strict'; tokenEnvVar: string; exemptPaths?: readonly string[] };

  /** Extra `createAgentExecutor` options — `mcpJsonInjection`, `promptAugmenter`, and the rest.
   *  `lifecycle`/`journal`/`classifyFailure` stay kernel-owned. */
  agentExecutor?: CreateJiniKernelBaseOptions['agentExecutor'];

  /** Body-parser limit. Defaults to Express's 100kb. `false` disables the parser entirely. */
  jsonBody?: false | { limit?: string | number };

  /** Runs after the security middleware and BEFORE any feature route mounts. The slot for a
   *  host-owned authorization middleware, or a handler that must shadow a built-in route under
   *  Express's first-match-wins routing. */
  beforeHttpExtensions?: readonly LocalNodeHttpExtension[];

  /** Async host tool contributions. Awaited after every feature's tools are registered and before
   *  any `afterTools` hook runs, so a catalog snapshot sees the complete registry. */
  toolContributors?: readonly ((context: ToolContributionContext) => Promise<void> | void)[];
}

export interface ToolContributionContext {
  readonly registry: ToolRegistry;
  readonly env: NodeJS.ProcessEnv;
}
```

Note `security` is a **narrower** union than `JiniKernelSecurity`: the preset owns `host` (it is the
thing that binds), so `host` is omitted from both arms, and `mode: 'host'` is not offered — a preset
that opens its own listener and installs no gate is a footgun, not a feature.

### 3.2 Widen the extension context and the returned handle

```ts
export interface LocalNodeHttpExtensionContext {
  readonly adapter: AdapterContext;
  readonly lifecycle: RunLifecycle;
  readonly dataDir: string;
  // new — closes gaps #17 and #27
  readonly registry: ToolRegistry;
  readonly toolExecutor: ToolExecutor;
  readonly agentExecutor: AgentExecutor;
}

export interface LocalNodeDaemon {
  readonly url: string;
  readonly server: Server;
  stop(): Promise<void>;
  readonly activeFeatures: readonly string[];
  // new — a host that supplies `onRunStarted` needs these to drive a run at all
  readonly kernel: Pick<JiniKernelBase, 'lifecycle' | 'registry' | 'toolExecutor' | 'agentExecutor'>;
}
```

Both are additive: widening a context object handed *to* a callback, and adding a property to a
returned object, break no existing caller. Zana reads only `url`, `stop`, and `activeFeatures`
(`apps/server/src/main.ts:147-160`).

### 3.3 A `ToolExecutor` decoration seam — the one that matters

```ts
// kernel-base.ts
export interface CreateJiniKernelBaseOptions {
  readonly storage: JiniKernelStorage;
  readonly agentExecutor?: Omit<Parameters<typeof createAgentExecutor>[0], 'lifecycle' | 'journal' | 'classifyFailure'>;
  /**
   * Wraps the kernel's `ToolExecutor` before any feature receives it. The kernel builds the base
   * executor over its own registry and hands it here; whatever is returned is what `delegatedToolCalls`,
   * `daemonDb`, `terminal`, and every host route are given. Identity by default.
   *
   * Decorators see every dispatch, including nested ones a decorator itself triggers — which is the
   * property a read-only constraint or an audit trail depends on.
   */
  readonly decorateToolExecutor?: (base: ToolExecutor, context: { registry: ToolRegistry }) => ToolExecutor;
}
```

Threaded through `ComposeJiniKernelConfig.decorateToolExecutor` and
`CreateLocalNodeDaemonConfig.decorateToolExecutor`. Applied at `kernel-base.ts:156`, immediately
after `createToolExecutor({ registry })` and before the returned object is built, so every consumer
sees the decorated one and none can accidentally reach past it.

### 3.4 An `AgentsHttpDeps`-level agents seam

```ts
readonly agents?: {
  /** Raw detector; results are filtered by executor compatibility and projected onto the wire shape. */
  readonly detector?: () => Promise<readonly DetectedAgent[]>;
  /**
   * Full override of `GET /api/agents`. Mutually exclusive with `detector` — supplying both is a
   * boot error naming both, never a silent precedence rule. Whatever this returns is serialized
   * verbatim, so a host may carry fields `AgentSummary` does not declare.
   */
  readonly listAgents?: () => Promise<readonly AgentSummary[]>;
  readonly rescanAgents?: () => Promise<readonly AgentSummary[]>;
};
```

Verbatim serialization is the point: it is what preserves Tovu's `carriesOwnMemory` and
`supportsTools`, which `projectDetectedAgent` structurally cannot.

### 3.5 A `toolCatalog` catalog override

```ts
readonly toolCatalog?: {
  /** Replaces the sqlite-FTS-backed catalog. When supplied the feature no longer requires sqlite
   *  storage, and `afterTools` reseeding is skipped — the host owns snapshotting. */
  readonly catalog?: ToolCatalogHttpDeps['catalog'];
};
```

### 3.6 Two new features — and the one thing that **cannot** be additive

`attachments` and `componentCatalog` are the two route families Tovu mounts that have no feature.
Adding them to `createBuiltInFeatures`'s return array is where the only real hazard lives.

`local-daemon-v1` has `activation: 'all-permitted'` (`feature.ts:JINI_PROFILES`), and
`resolveFeatureActivation` activates *every* catalogued feature whose `provides` are all within the
grant set (`feature-activation.ts:174-177`). So a new feature declaring, say,
`provides: ['run:transport']` would **auto-activate for every existing caller including Zana** — and
because both new features would `requireOptions` a host-supplied store or catalog
(`builtin-features.ts:334-343`), Zana's next boot would throw:

```
jini: feature "attachments" is active but "featureOptions.attachments" was not supplied
```

That is a hard regression, and the profile-immutability comment at `feature.ts` does not protect
against it — it promises the *grant set* will not silently change, not that the *catalog* will not.

**The fix, and it is fully additive:** give each new feature a capability id that no shipped profile
grants.

```ts
export type CapabilityId =
  | /* ...14 existing... */
  | 'run:attachments'   // stage and claim run-scoped uploads
  | 'ui:catalog';       // searchable component-descriptor catalog
```

Adding union members keeps `CAPABILITY_ID_SET`'s two-directional exhaustiveness check satisfied,
widens `Partial<Record<CapabilityId, boolean>>` (optional keys — no call site breaks), leaves
`CORE_CAPABILITIES` alone, and leaves both profiles' grant arrays alone. Zana therefore sees the two
features land in `inactive` with `reason: 'capability-denied'`, mounts nothing, and boots unchanged.
Tovu opts in with `capabilities: { 'run:attachments': true, 'ui:catalog': true }`.

**This constraint must be written down as a rule, not just applied once:** *every* feature added to
the built-in catalog from here on must provide at least one capability outside `local-daemon-v1`'s
grants, or it silently changes the surface of every deployed daemon. It belongs in
`builtin-features.ts`'s module header.

### 3.7 What Tovu's call site would then look like

Roughly 120 host lines replacing 1,155 — the ~1,000 lines that disappear are the assembly, not the
policy. Sketch:

```ts
const attachmentStore = await createDiskAttachmentStore({ uploadDirectory: ATTACHMENT_UPLOAD_DIRECTORY });

const daemon = await createLocalNodeDaemon({
  dataDir, packs: [], port, host: '127.0.0.1',
  storage: { kind: 'memory' },
  discoveryFile: false,
  security: { mode: 'sidecar-strict', tokenEnvVar: 'TOVU_AGENT_DAEMON_TOKEN',
              exemptPaths: [DELEGATED_TOOL_CALLS_PATH] },
  jsonBody: { limit: '6mb' },
  features: { daemonDb: false, toolCatalog: false, xai: false, modelProxy: false },
  capabilities: { 'run:attachments': true, 'ui:catalog': true },
  agentExecutor: { mcpJsonInjection: resolveMcpJsonInjection(daemonUrl),
                   promptAugmenter: assistantPromptAugmenter },
  decorateToolExecutor: (base, { registry }) =>
    withToolFailureRecovery(withToolAttemptAudit(withReadOnlyToolConstraint(base, { registry }),
                            auditSink, { workspaceId }), { surfaceExchanges, registry }),
  toolRegistrations: [...buildAssistantToolRegistrations(...), ...frontendControl.toolRegistrations],
  toolContributors: [
    ({ registry }) => attachFederatedMcpTools({ registry, deps, extraConnections }),
    ({ registry }) => registerInstalledAgentPluginTools(registry, { workspaceId }),
    ({ registry }) => registerInstalledSkillTools(registry, { workspaceId }),
    ({ registry }) => registerEnabledPluginCapabilityTools(registry, deps),
  ],
  beforeHttpExtensions: [
    (app) => { app.use('/api/runs/:runId', requireRunOwnership(runOwners));
               app.get('/api/runs', createOwnedRunListHandler({ lifecycle, registry: runOwners })); },
  ],
  httpExtensions: [
    (app, { adapter, toolExecutor }) => registerMcpUiToolCallsRoute(app, { toolExecutor, surfaceExchanges }),
    (app) => registerA2uiActionsRoute(app, { surfaceExchanges }),
    (app, { adapter }) => registerComponentCatalogRoutes(app, { catalog: buildComponentCatalogQuery() }, adapter),
    (app, { adapter }) => registerAttachmentRoutes(app, { store: attachmentStore }, adapter),
    frontendControl.httpExtension,
  ],
  featureOptions: { agents: { listAgents: listAssistantAgents, rescanAgents: rescanAssistantAgents } },
  resolveDelegatedPrincipal: resolvePrincipal,
  onRunStarted: onStarted,
});
```

One ordering problem this sketch does **not** solve: `registerFederationAdmissionsRoute`
(`:1003`) mounts a route whose deps (`federationAdmissionReports`) are produced by a
`toolContributor`. `httpExtensions` run during composition, before contributors would. Simplest
resolution: have that contributor write into a host-owned mutable ref the extension closes over —
the same shape the preset already uses for `xaiListenerRef` (`create-local-node-daemon.ts:293`).

---

## 4. Recommendation

> **One package, one preset. Add the seams; do not add a second host preset, and do not split the
> package.**

Reasoning, in order of weight:

**1. The core/preset split already exists and is drawn in the right place.** `composeJiniKernel`
mounts onto a caller's app and never listens (`compose-jini-kernel.ts:113`); `createLocalNodeDaemon`
is explicitly a wrapper over it (`create-local-node-daemon.ts:13-19`); `host-bootstrap.ts` holds the
listener-lifecycle primitives with no CLI shape baked in. What is missing is not a boundary. Nine of
the eleven `(c)` gaps are a field the core already accepts and the preset does not forward.

**2. Every difference between Zana's shape and Tovu's shape reduces to a config value or a catalog
feature — none to a different assembly.** §2 enumerates 31 behaviours. After the §3 seams, zero
remain that would require a second composition path. Storage, security posture, body limit,
middleware position, executor options, executor decoration, agents source, catalog backing: all
config.

**3. One process versus two is a property of the caller, not the library.** `createLocalNodeDaemon`
runs in whatever process invokes it — it opens a listener and returns a handle; it does not fork,
supervise, or assume. Zana invokes it from its only process (`apps/server/src/main.ts`). Tovu would
invoke it from the child process its CMS already spawns (`daemon-supervisor.ts` §spawn, which sets
`TOVU_WORKSPACE`/`TOVU_PARENT_PID` and `detached: true`). The spawn, the watchdog, the respawn
backoff, and the crash-loop cap all stay in Tovu, unchanged and unshared. Neither host pays for the
other's shape, because the shape was never in the preset.

**4. A second preset would recreate exactly the drift the current design was written to end.**
`compose-jini-kernel.ts:7-11` states the reason directly: two assemblies sitting beside each other
disagree the moment someone adds a family to one, *and the disagreement is invisible because both
compile*. A `createSidecarDaemon` next to `createLocalNodeDaemon` is that shape, with two consumers
to keep it drifting.

**5. Separate npm packages buy nothing the capability profile does not already give.** The isolation
argument for a split is "Zana should not carry Tovu's surface" — but that is what
`JINI_PROFILES`/`capabilities`/`features` are for, and they enforce it at boot with a named error
rather than at install time. The cost is real and immediate: a fourth `@jini-ai/*` version to lock
across three repos that are already skewed (Zana on `@jini-ai/server@^0.3.0` +
`http-kit@^0.3.2`; Tovu on `http-kit@^0.3.3`).

**6. Corroborating evidence that the boundary is already right:** `sidecar-strict` was designed for
a threat model no shipped consumer has, and it has tests (`packages/server/src/__tests__/compose-jini-kernel.test.ts`,
`builtin-features.test.ts`) but no production caller. Someone drew Tovu's shape into the core and
never wired it up. That is a plumbing debt, not a design debt.

**What I am *not* recommending:** merging Tovu's daemon into Zana's, sharing a process, or moving
any of §2.7 into `@jini-ai/server`. Tovu's two-process split is a deliberate ADR-049 correction
("Tovu does not spawn coding-agent CLIs itself", `agent-daemon-server.ts:2-3`) and nothing here
argues with it.

---

## 5. Adoption sequence for Tovu

Ordered so each step is independently revertible and none of them is a big-bang cutover.

| Stage | Work | Repo | Verifiable by |
|---|---|---|---|
| A | Add §3.1–3.5 seams + §3.6 capabilities/features. No behaviour change with all seams omitted. | Jini | Zana boots unchanged; `activeFeatures` list identical. |
| B | Add a route-inventory assertion to Zana using `getRouteRegistrationInventory` (`http-kit/src/route-registration-guard.ts:109`) as a regression fence before anything moves. | Zana | Snapshot test. |
| C | Tovu adopts `@jini-ai/server` for **listener + security + runs + agents only**, keeping its own tool executor, catalog and extension routes mounted through `httpExtensions`. | Tovu | Existing e2e; the `agent-daemon-server.session-resume-wiring.unit.test.ts` source-order assertion needs rewriting — it asserts against raw file text (`:719-727`). |
| D | Move the decorated executor onto `decorateToolExecutor`; move the four async registrars onto `toolContributors`. | Tovu | Tool-audit rows still written; `search_tools` still finds federated + plugin + skill tools. |
| E | Delete the assembly half of `agent-daemon-server.ts`. | Tovu | ~1,000 lines gone; policy lines remain. |

Stage A is the only Jini work and is a prerequisite for nothing else Zana wants — so it can land
whenever, and Zana is unaffected either way.

---

## 6. Risks

### 6.1 The single biggest risk

**Adopting the preset without §3.3 silently removes Tovu's read-only tool constraint and its tool
audit trail, and every affected request still returns 200.**

Mechanism, end to end:

1. Tovu's `/api/delegated-tool-calls` is served by `registerDelegatedToolRoutes` with Tovu's own
   decorated executor (`agent-daemon-server.ts:855` → `:448` → `assistant/tool-executor-stack.ts`).
2. Under the preset, that route is the `delegatedToolCalls` feature, which wires
   `services.context.kernel.toolExecutor` directly (`builtin-features.ts:569`).
3. `kernel.toolExecutor` is a bare `createToolExecutor({ registry })` (`kernel-base.ts:156`) with no
   interposition point anywhere in `CreateJiniKernelBaseOptions` (`:74-77`).
4. So `withReadOnlyToolConstraint` is gone. Tovu's own comment at `:805-810` explains why that
   matters: the route's `requireReadOnly` check answers for the *named* tool id, and "a decorator can
   dispatch another" — the constraint is what carries read-only past the route into every nested
   dispatch. Without it, `@jini-ai/mcp`'s `execute_readonly_delegated_tool` becomes an
   unconstrained delegated call.
5. And `withToolAttemptAudit` is gone, so `agent_tool_attempts` stops recording. Tovu's comment at
   `:434-440` notes the base executor mints audit records only *after* authorization resolves, so
   unknown-tool and throwing-authorization cases leave **no trace at all**.

Both failures are silent: routes respond, tools execute, chat works. The only observable is an audit
table that quietly stops growing and a constraint that quietly stops constraining. Nothing in
Tovu's current test suite would necessarily fail, because the tests exercise the routes, not the
decorator identity.

**Mitigation:** land §3.3 before Stage C, and add a Tovu test that asserts a `requireReadOnly`
delegated call which dispatches a *write* tool is refused, plus one that asserts an
unknown-tool-id call still writes a `requested` audit row. Both are properties of the decorator
stack, not of any route.

### 6.2 Secondary risks

| Risk | Why | Mitigation |
|---|---|---|
| Middleware **order** becomes a library property rather than a readable line | Tovu's bearer-before-parser, ownership-before-runs, shadow-before-list invariants currently live in visible adjacent statements (`:825-846`). Under the preset they become the *correctness of a seam's position*. A seam one slot off fails open and still returns 200. | Route-inventory assertion (Stage B) plus an explicit ordering test in `@jini-ai/server` for `beforeHttpExtensions`. |
| Catalog snapshot vs async contributors | Tovu already shipped this bug once (`:1017-1021`, found 2026-07-30 — tools executable but invisible to `search_tools`). `toolContributors` must be awaited *before* `afterTools`, not merely before routes. | Test: register a tool from a contributor, assert `search_tools` finds it. |
| `carriesOwnMemory` silently dropped | `projectDetectedAgent` has a fixed field set; `apps/admin/src/lib/assistant-transport.ts` reads the field to decide whether to resend the transcript. Losing it degrades multi-turn chat with no error. | §3.4 verbatim passthrough; assert the field survives a round trip through `GET /api/agents`. |
| `/api/health` becomes unauthenticated | `probe`-phase routes mount before the strict gate by design (`compose-jini-kernel.ts:280`, `:100-101`). Tovu's gate covers everything today. | Deliberate and defensible, but it is a surface change on a daemon that can start real agent runs. Decide explicitly; do not discover it. |
| Executor behaviour change | The kernel's `AgentExecutor` adds `journal` and `classifyFailure` (`kernel-base.ts:144-149`), which Tovu's omits. Retry classification changing under a live product is not free. | Land Stage C with runs still driven by Tovu's `onRunStarted`, and compare run outcomes before switching executors. |
| Version skew across three repos | Zana `@jini-ai/server@^0.3.0`, `http-kit@^0.3.2`; Tovu `http-kit@^0.3.3`. `@jini-ai/server`'s own deps are all `workspace:*` (`packages/server/package.json:44-51`), so published ranges are resolved at publish time. | Verify the published `@jini-ai/server` range admits Tovu's `http-kit` before Stage C. |

---

## 7. Unknowns

Three, stated rather than guessed:

1. **`DelegatedToolBridge`'s `lifecycle.emit()` coupling.** Tovu's central architectural claim
   (tool execution cannot move out of the daemon process) is consistent with everything I read from
   both ends, but I did not open `@jini-ai/daemon`'s `DelegatedToolBridge` to confirm the mechanism
   directly. It does not change any recommendation here — every design in §3 keeps tool execution
   in the same process as the `RunLifecycle` — but it is not first-hand verified.

2. **Whether `withToolFailureRecovery`'s surface-exchange behaviour survives decoration ordering.**
   `decorateToolExecutor` hands the host the base executor and takes back whatever it returns, which
   preserves Tovu's stack exactly. What I did not verify is whether any *feature* holds a reference
   to the executor before decoration would apply — I read the three call sites
   (`builtin-features.ts:474, 504, 569`) and all three read `context.kernel.toolExecutor` lazily
   inside `http`, so applying the decorator at `kernel-base.ts:156` should be sufficient. Not tested.

3. **Whether Tovu's `apps/admin` transport depends on any route *absent* from Jini's catalog beyond
   the four identified** (`mcp-ui-tool-calls`, `a2ui-actions`, `federation-admissions`,
   `component-catalog`). I inventoried the daemon's own mounts, not the admin client's full request
   surface. A route the admin calls that neither the catalog nor `httpExtensions` covers would
   surface as a 404 at Stage C, not silently — so the risk is bounded, but the inventory is not
   complete.

---

## 8. Handoff contract

- **Inputs used:** Jini `packages/server/src/{index,create-local-node-daemon,compose-jini-kernel,kernel-base,feature,feature-activation,builtin-features,host-bootstrap}.ts`; Jini `packages/http-kit/src/{frontend-control,api-security-middleware,route-registration-guard}.ts`; Tovu `apps/website/src/server/inbound/assistant/agent-daemon-server.ts` (full), `apps/website/src/index.ts`, `apps/website/src/server/runtime/lifecycle/daemon-supervisor.ts`, `apps/website/src/server/runtime/composition/modules/assistant.ts`, `apps/website/src/assistant/{agents,tool-executor-stack}.ts`, `apps/website/src/platform/db/sqlite/content-db.ts`; Zana `apps/server/src/main.ts`; all three `package.json`s.
- **Output:** this file.
- **Risks:** §6. The blocking one is §6.1.
- **Suggested next assignee:** Programmer, scoped to Stage A only (Jini `packages/server` seams) — with §3.6's capability rule enforced, since that is the one change that is not additive if done the obvious way. Security Agent should review §6.1 and the `/api/health` exposure question before Stage C.
- **Not done, deliberately:** no code written in any repo; no git write commands run.
