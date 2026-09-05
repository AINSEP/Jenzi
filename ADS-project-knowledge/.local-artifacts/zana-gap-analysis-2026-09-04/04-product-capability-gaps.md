# Zana Product Capability Gap Analysis — System Design (Pipeline)

Date: 2026-09-04
Author: System Design agent, dispatched by Coordinator for cross-agent gap analysis
Scope: demand-side capability checklist for a Lovable-like product ("describe a SaaS/web app →
polished product with frontend, backend, auth, DB, payments, deploy") and coverage assessment
against Jini, Tovu, and app-chassis. Complements parallel code-inventory agents on Jini/Tovu.

## Method

- Read `open_source_lovable_bolt_replit_copy.md` (parts catalog), `app-chassis/README.md`, and
  `TODO.md` to ground the checklist and Zana's own stated scope.
- Used codebase-memory-mcp (`get_architecture`, `search_graph`, `search_code`, `get_code_snippet`)
  against indexed projects: `Users-la-Programming-OSS-Repos-bolt.diy` (4405 nodes),
  `Users-la-Programming-OSS-Repos-open-lovable` (1858 nodes), `Jini` (35224 nodes), `Tovu`
  (55394 nodes), `Users-la-Programming-OSS-Repos-onlook` (9604 nodes), `open-saas` (3671 nodes).
  Every claim below cites a real file/symbol found this way; anything not directly verified is
  marked UNVERIFIED.
- Did not duplicate the deep Jini/Tovu code inventories other agents are producing; spot-checked
  the specific packages named in the brief plus a few adjacent ones needed to judge fit.

## 1. Reference implementations: how the two closest OSS projects actually work

### bolt.diy — WebContainer-native, browser-only sandbox

- Runtime: `@webcontainer/api`, booted client-side in
  `app/lib/webcontainer/index.ts` (`WebContainer.boot({ coep: 'credentialless', forwardPreviewErrors: true })`).
  No server-side sandbox at all — the "sandbox" is a Node runtime running **inside the user's
  browser tab**. This is StackBlitz's proprietary-ish tech; a self-hosted clone inherits the same
  browser/COOP-COEP constraints and cannot trivially move to a different execution substrate.
- Generation → apply loop: the LLM emits a structured "artifact" (`<boltAction type="file">`,
  `type="shell"`, `type="start"`, `type="build"`, `type="supabase">`) parsed by a message parser
  and executed one-by-one by `ActionRunner` (`app/lib/runtime/action-runner.ts`, 761 lines).
  `#runFileAction` writes directly to the WebContainer FS; `#runShellAction` runs commands in a
  persistent shell; `#runStartAction` boots `npm run dev` non-blockingly; a dedicated `supabase`
  action type exists for migration files and queries, dispatched to a `SupabaseAlert` UI component.
- Error-repair signal: `webcontainer.on('preview-message', ...)` — WebContainer forwards uncaught
  exceptions and unhandled promise rejections **from the preview iframe itself** back into the
  host app, which raises an `actionAlert` the chat UI can feed back to the model. There's also a
  bespoke shell-command validator (`#validateShellCommand`) that pre-empts common failure modes
  (missing dirs, `rm` on non-existent files) before they even hit the LLM repair loop.
- Files/preview stores: `app/lib/stores/files.ts`, `app/lib/stores/previews.ts`,
  `app/lib/stores/terminal.ts`, `app/routes/webcontainer.preview.$id.tsx`.

### open-lovable — server-side sandbox (E2B/Vercel), vite-based, explicit HMR error loop

- Sandbox: pluggable `SandboxProvider` interface (`lib/sandbox/types.ts`) with concrete
  `E2BProvider` (`lib/sandbox/providers/e2b-provider.ts`, `setupViteApp`/`restartViteServer`) and a
  `VercelProvider` — both run a real Vite dev server inside a remote sandbox (not in-browser), so
  this pattern generalizes to any hosting substrate with a container/VM API, unlike bolt.diy's
  WebContainer dependency.
- Generation loop: `app/api/generate-ai-code-stream/route.ts` → streams code → applied via
  `app/api/apply-ai-code-stream/route.ts` / `apply-ai-code/route.ts`. Edit-specific requests go
  through `app/api/analyze-edit-intent/route.ts` + `lib/context-selector.ts`
  (`selectFilesForEdit`, `analyzeEditIntent`, `findComponentFiles`) — i.e., a real "which files
  does this edit touch" retrieval step before regenerating, not full-project regeneration on every
  turn. `app/api/conversation-state/route.ts` persists multi-turn state server-side.
- Error-repair loop (concretely, end to end): client-side `components/HMRErrorDetector.tsx`
  (`checkForHMRErrors`) watches the live preview iframe for Vite HMR error overlays →
  `app/api/report-vite-error/route.ts` records them → `app/api/monitor-vite-logs/route.ts` polls
  sandbox logs → `lib/build-validator.ts` (`classifyError`, `ErrorType`) buckets failures (syntax,
  missing import, etc.) → `app/api/restart-vite/route.ts` / `setupViteApp`/`restartViteServer` on
  the provider recover the dev server. This is the most complete, portable error-repair reference
  of anything reviewed — it is provider-agnostic (E2B or Vercel) and doesn't depend on
  WebContainer-specific APIs.
- Also has a website-cloning path (`app/api/extract-brand-styles/route.ts`,
  Firecrawl-style scraping components) — not needed for Zana's prompt-first positioning but cheap
  to ignore rather than a liability.

**Bottom line on the two references:** open-lovable's architecture (server sandbox abstraction +
explicit HMR-error → classify → repair loop + file-scoped edit intent) is the better blueprint for
Zana than bolt.diy's browser-only WebContainer model, because Zana will need server-side generated
backends (auth/DB/payments) that a pure-browser sandbox can't run anyway.

## 2. Checklist and coverage matrix

`Required` column: **must** (blocks a usable v1), **should** (expected soon after), **later**
(explicitly deferred, e.g. by TODO.md), **out-of-scope** (Bolt/Replit-shaped, not needed for a
Lovable-positioned product).

| Capability | Required for v1 | Jini | Tovu | app-chassis | Gap | Cheapest path to close |
|---|---|---|---|---|---|---|
| Prompt → multi-file React app generation | must | No — `packages/vibecoding` is HTML-region patch/undo-redo (`packages/vibecoding/src/core/history.ts`, `html/regions.ts`), not project scaffolding | No — website is CMS/theme-driven, not prompt-generated React | No — no codegen pipeline exists; only capability ports + a DB provider stub | **blocking** | Port open-lovable's generate→apply→context-selector pipeline onto app-chassis's manifest/tools.ts model |
| Project scaffolding / starter templates | should | No | Partial — theme/manifest system (`validateManifestV2`, `loadTheme`) is a scaffolding *pattern* but for CMS themes, not apps | No — `packages/templates` is an empty placeholder | **major** | Reuse bolt.diy/open-lovable starters + open-saas as an auth/billing template |
| Code-execution sandbox | must | No — `packages/platform/src/sandbox-env.ts` sandboxes the **coding agent's** file/tool access, not a running generated app | No | No — `apps/daemon` only serves app-chassis's own materialized app | **blocking** | E2B (pay-per-use, zero infra) for hosted v1; WebContainer only if staying local-first |
| Live preview infrastructure | must | No | No | No | **blocking** | Tied to sandbox choice above; open-lovable's iframe+HMR pattern is directly portable |
| File-tree + code editor UI | should | Partial — an `AssetTreeBrowser` component exists in `packages/ui` cluster, but no Monaco-class editor found | No | No | minor–major | Monaco + xterm.js are commodity; cheap to bolt on once sandbox exists |
| Agent loop with tool calling | must | **Yes** — `packages/agent-runtime` (ACP hub to Claude/Codex/Gemini/OpenCode/Cursor; provider streams for Anthropic/OpenAI/Azure/Google/Ollama) | **Yes** — `apps/website/src/assistant/byok-provider-turn.ts`: full multi-provider tool-calling turns (Anthropic/Google/Azure) with per-provider schema sanitization | Partial — `search_tools`/`call_tool` meta-tools + `ToolRegistry` designed, minimally implemented | **minor** | Best-covered capability found; point existing plumbing at app-generation-specific tools |
| Error-repair loop (build/runtime → auto-fix) | must | No — `packages/artifacts` has a "stub-guard" for regression in single AI-generated documents, not compile/runtime error repair | UNVERIFIED beyond not finding it | No | **blocking** | Directly copy open-lovable's HMRErrorDetector → report-vite-error → classifyError → restart loop |
| Design system / on-brand generated UI | should (must for "polished") | No | **Yes (adjacent)** — real theme/token + presentation-settings system (`setActiveTheme`, `getPresentationSettings`) for CMS sites | No — `themes/` placeholder; TODO.md flags "single vs multi-theme" as still undecided | **major** | Port Tovu's theme/token contract into app-chassis; the "taste" problem itself is unsolved anywhere |
| Visual edit (click element → change code) | should | Partial — `packages/ui/src/renderers/annotation-canvas` supports screenshot+mark-up feedback, not DOM→JSX source binding | No | No | **major** | Closest real reference is external: Onlook's AST-based JSX parser (`packages/parser`) bound to a live `code-provider` sandbox |
| Generated-app auth | must | No — CMS identity (`packages/cms/src/identity`) is for Jini's own users | No — admin session/login is Tovu's own auth | Port declared (README) but package empty | **blocking** (minor if Zana defaults to Supabase Auth rather than building its own) | Default every generated app to Supabase Auth; skip building a bespoke auth module for v1 |
| Generated-app database + migrations | must | Own CMS data model only (content-types/index-provisioning), not reusable per-project | Own SQL migrations (54 files) for Tovu itself, not per-project | **Yes (real seed)** — `packages/db` SQLite provider implementing `DbPort`, exposed via `ensureTable/addField/list/insert` tools | minor–major | Extend app-chassis's existing DB port with migrations + a Postgres/Supabase provider |
| Generated-app payments | must (should acceptable for v1) | No | Not confirmed for generated apps | `packages/payments` empty stub | **blocking**, but cheap | Port open-saas's Stripe/LemonSqueezy webhook+checkout pattern (`template/app/src/payment/`) |
| Deployment / hosting of generated app | must | No | Real static-site deploy pipeline (`apps/website/src/features/deployments/`: S3-compatible targets, publish-credentials, hosting-setup builders) — but for Tovu's own static output, not arbitrary full-stack apps | No | **blocking** for generic hosting | Coolify/Dokploy adapter, or Vercel/Netlify API for v1; Tovu's static-publish pattern only covers a static-export tier |
| GitHub sync | should | No | Partial signal — a "source-control ProvidersTab" exists in admin (UNVERIFIED depth) | No | major (well-trodden) | Copy bolt.diy's GitHub tab/connection components wholesale |
| Version history / rollback | should | **Yes (adjacent)** — `packages/vibecoding/src/core/history.ts` (`push/undo/redo/snapshot/restore/transaction`) is a real, working edit-history engine, scoped to HTML-region edits | No | No | **minor** | Generalize Jini's history engine from HTML regions to whole-project file snapshots |
| Multi-project management | should | No (single product) | No (single product) | Architecturally intended (one runtime for site/desktop/hosted) but `apps/desktop`, `apps/studio` are empty | **major** | Design exists in app-chassis README; needs building |
| Zana admin/dashboard itself | must | No | **Yes — best coverage in this review.** `apps/admin` (2196 nodes): workspaces, users/roles, connectors, assistant settings, redirects, forms, newsletter | No | **minor** | Adapt/fork Tovu's admin shell as Zana's project/workspace admin rather than building new |
| Secrets / env management | must | Real primitive: `packages/mcp/src/core/secure-write.ts` (`writeSecretFileAtomic`) + token store, scoped to local MCP/OAuth creds | Real primitive: `publish-credentials/aad.ts` (encrypted credential storage for deploy targets) | No | minor–major | Generalize either existing encrypted-credential primitive into one per-project secrets store |
| BYOK model routing | must | **Yes** | **Yes** | Stub only | **none** | Integration/selection decision, not a build gap — two independent mature implementations exist |
| Observability / cost tracking | should | Partial — usage events exist at the agent-run level (`emitTurnEndUsage`, `emitEnd`) | UNVERIFIED — no cost-dashboard evidence found | No | **major** for a user-facing dashboard | Build a UI over Jini's existing usage-event stream |
| Collaboration (teams/workspaces) | later (real-time co-edit) / should (basic teams) | Workspace/roles model exists (CMS identity) | Workspace/roles model exists (admin) | No | **none** for basic teams; real-time co-editing is later | Reuse either workspace/roles model; defer live co-editing |
| Creation studio / extension-store (TODO.md) | later — explicitly deferred by Zana's own TODO.md ("do not build yet") | No | No | No | n/a | Correctly deferred; not a v1 gap |

## 3. Explicitly out of scope for Zana (Bolt/Replit-shaped, don't build)

Because Zana is positioned as Lovable-like (single opinionated framework: React), these Bolt/Replit
staples should be **actively avoided**, not just deprioritized — building them would be wasted
surface area:

- A general-purpose, multi-language cloud IDE shell (code-server/Theia-class product surface).
- An end-user-facing terminal/shell as a product feature.
- Multi-language project support — Zana only needs to generate React/TS.
- Standalone persistent cloud dev environments (Coder/Daytona/DevPod-style long-lived VMs per user)
  as a product in themselves, independent of a specific generated app.
- Real-time multiplayer collaborative code editing (Replit's flagship differentiator).
- A community/education layer or a public template marketplace-as-social-feed.
- General npm-package-browsing UI — the agent should decide and install packages, not the user.
- Arbitrary devcontainer/BYO-Docker support for end users.

## 4. The genuinely hard parts — called out bluntly

Per `open_source_lovable_bolt_replit_copy.md` §0/§27, the hard/expensive parts are: secure
sandboxing, hosted compute, browser preview infra, deployment reliability, prompt/context
engineering, design taste, and non-technical UX polish. Verified status of each against Jini/Tovu:

- **Secure multi-tenant sandboxing + hosted compute + browser preview infra**: **entirely
  unbuilt** in Jini, Tovu, and app-chassis. Jini's "sandbox" is agent-permission sandboxing, not
  app-execution sandboxing — a different problem with a different threat model. This is the
  single biggest engineering gap and the one with zero existing code to lean on anywhere in the
  three codebases reviewed. It is also a recurring cost center (compute-hours per preview), not a
  one-time build.
- **Deployment reliability**: Tovu de-risks the *static-site* slice (real S3-compatible publish
  pipeline with credential management and hosting-setup generation) but nothing exists for
  deploying a full-stack app with a running server/API and a provisioned database — that's a
  separate, unbuilt problem.
- **Prompt/context engineering**: partially de-risked — Jini's agent-runtime and Tovu's
  byok-provider-turn.ts both show mature multi-provider tool-calling plumbing, and open-lovable's
  context-selector shows a working "which files matter for this edit" pattern to imitate. But
  neither Jini nor Tovu has any of it aimed at *generating a coherent React app from a natural-
  language product description* — that prompt-engineering problem is unstarted.
- **Design taste / non-technical UX polish**: not de-risked by either codebase. Tovu's theme/token
  system is a good *mechanism* to reuse, but the taste problem (making AI-generated first-drafts
  look intentional) is unsolved anywhere in this review, and TODO.md confirms app-chassis hasn't
  even started the design-system authoring work it knows it needs.

## 5. Single biggest risk

Zana currently has zero code toward sandboxed execution + live preview of a generated app — the
one capability every other capability on this list (error-repair, visual edit, file-tree/editor,
even meaningful iteration) depends on, and the one the source vision doc itself flags as hardest
and most expensive. Jini and Tovu both look, from package names alone, like they de-risk this
("sandbox", "artifacts", "vibecoding") — verification shows they don't: those packages solve
adjacent problems (agent permission sandboxing, single-document artifact rendering, HTML-region
patching) for Jini's and Tovu's own products, not "run an arbitrary generated multi-file app and
stream its live preview back to a chat UI." Everything else in this matrix (auth via Supabase,
payments via Stripe/open-saas pattern, admin via forking Tovu's admin shell, model routing via
either existing BYOK layer) has a cheap, concrete path to close. This one does not — it requires
either integrating a third-party sandbox provider (E2B/Daytona, ongoing hosted cost) or a
multi-month internal build, and no amount of internal code reuse shortens that.
