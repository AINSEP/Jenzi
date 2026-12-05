# Jini Reuse Inventory for Zana

**Analyst:** CodeBase Analyzer (dispatched, `<<SUBAGENT_DISPATCH>>`)
**Date:** 2026-09-04
**Subject repo:** `/Users/la/Programming/Jini` (branch `general-work`, HEAD `cadcb4bd`)
**Target repo:** `/Users/la/Programming/Zana/app-chassis` (skeleton — `apps/{daemon,desktop,studio,web}`, `packages/{admin,ai,auth,cli,core,db,payments,plugins,storage,templates,themes,ui}`, `providers/supabase`, `skills/`, `plugins/`, `themes/`)

## Sampling Notice

**Files sampled:** `get_architecture`/`search_graph` over the Jini codebase-memory-mcp index (35,224 nodes, indexed at HEAD `cadcb4bd`); every priority package's `package.json` (name/private/version/exports/bin, read directly, not from the graph); live `npm view` lookups against the real npm registry for every `@jini-ai/*` package name (ground truth on publish status, not inferred); full `README.md` for `vibecoding`, `sandbox`, `admin`, `ui`, `artifacts`, `mcp`, `chat`, `core`, `daemon`, `http-kit`, `registry`, `memory`, `protocol`, `sidecar`, `platform`, `desktop-host`, `cli`, `capability-providers`, `agent-plugins`, `plugins`, `integrations`, `cms`, `devops`; full file listing of `vibecoding/src`, `sandbox/src`, `agent-runtime/src`, `admin/src`, `ui/src` (top-level + `asset-tree-browser`, `html-editor`, `renderers`), `devops/src/deploy`; targeted `search_graph` for tool-turn/agent-loop functions in `agent-runtime`; `rg` for monaco/codemirror, git-sync libraries, deploy/vercel/netlify, scaffold/template keywords across `packages/`; full read of `Jini/tovu-learnings.md` and `Jini/todo.md`; `pnpm-workspace.yaml` and root `package.json`.

**Files excluded:** Source bodies of most individual functions inside `agent-runtime/src/providers/*`, `daemon/src/agent-executor.ts`, `chat/src/react/**`, and `ui/src/features/**` were not read line-by-line — package-level architecture was established from READMEs (which in this repo are unusually precise/self-auditing, cross-checked against real file trees and `npm view`) plus targeted symbol search, not full-file reads. `packages/harness-engineering` (2,055 nodes — this is Jini's own vendored copy of the AI-Dev-Shop toolkit, not product code) was not analyzed — out of scope. `examples/`, `foundry/` (untracked, not in the workspace per `pnpm-workspace.yaml`'s own comment), and test files (`__tests__/**`) were not read. Zana's own `app-chassis` was only directory-listed (`find -maxdepth 3`), not read file-by-file — this report is about what Jini offers, not a gap-fit against Zana's actual (stub) code.

**Confidence levels by finding category:**
- Package purpose / architecture: **High** (README + file-tree + graph triangulated for every priority package)
- npm publish status: **High** (live registry lookups, not assumed — see verdict table)
- "What Zana would still have to build": **Medium** — grounded in each package's own stated "Status"/"not built yet" sections, not exhaustively verified by reading every source file
- Known-unstable areas (from `todo.md`): **High** (direct quote/citation, not inferred)
- Fit against Zana's specific chassis shape: **Low-Medium** — Zana's `app-chassis` was directory-listed, not read; the mapping below is structural (package-name correspondence), not verified against Zana's actual stub contents

Note: Confidence reflects sample coverage, not model certainty. A High-confidence finding means the sample was broad enough to support the conclusion. A Low-confidence finding is a hypothesis requiring human verification.

---

## 1. Verdict Table

| Jini package | npm published? | Verdict | One-line reason |
|---|---|---|---|
| `agent-runtime` | ✅ `@jini-ai/agent-runtime@0.3.2` | **REUSE AS-IS** | Real multi-provider (Anthropic/OpenAI/Azure/Google/Ollama/aihubmix) tool-calling loops with streaming + auto-retry, plus 160 portable design/frontend Skill packages and craft rulebooks |
| `sandbox` | ❌ 404 — not published | **REUSE WITH ADAPTATION** | Real E2B Firecracker microVM isolation + default Vite/React template, but only 1 of 3 planned backends is built and it must be consumed via monorepo copy, not npm |
| `vibecoding` | ❌ 404 — not published | **REUSE WITH ADAPTATION** | Generic conversational-edit-loop core exists and is solid, but the only concrete `EditTarget` implementation is for single HTML documents — no file-tree/multi-file-project target exists |
| `chat` | ✅ `@jini-ai/chat@0.3.4` | **REUSE WITH ADAPTATION** | Mature chat vocabulary + streaming + a working React chat-pane (praised in Tovu's own integration notes), but ships zero CSS/DOM docs — expect real styling archaeology |
| `core` | ✅ `@jini-ai/core@0.3.1` | **REUSE AS-IS** | Zero-dependency DI/pack-composition kernel + tool registry + redaction/auth primitives; exactly the shape a daemon-style backend needs |
| `daemon` | ✅ `@jini-ai/daemon@0.3.2` | **REUSE AS-IS** | Run lifecycle, event log, tool-execution boundary, and the `AgentExecutor` that spawns/streams a real coding-agent CLI — this is the run-orchestration backbone Zana needs |
| `http-kit` | ✅ `@jini-ai/http-kit@0.3.3` | **REUSE WITH ADAPTATION** | Composable Express route packs + SSE, embeddable into an existing app (`composeJiniKernel`, added 2026-07-29) — but routes are fixed-path/unauthenticated by default (see gaps below) |
| `mcp` | ✅ `@jini-ai/mcp@0.3.1` | **REUSE AS-IS** | Generic MCP server/client, OAuth+PKCE, a bootable `jini-mcp` binary — useful if Zana wants generated apps or its own agent to expose/consume MCP tools |
| `protocol` | ✅ `@jini-ai/protocol@0.3.1` | **REUSE AS-IS** | Pure zod-schema wire contract (Run/Event/Registry/Error types), zero product coupling |
| `registry` | ✅ `@jini-ai/registry@0.1.2` | **REUSE AS-IS** | Static/GitHub/SQLite-backed content-registry with real signature verification — fits Zana's `packages/templates`/`packages/themes` need almost exactly |
| `platform` | ✅ `@jini-ai/platform@0.3.0` | **REUSE AS-IS** | OS/process/filesystem/toolchain-discovery/SSRF-safe-fetch substrate underneath a daemon |
| `sidecar` | ✅ `@jini-ai/sidecar@0.3.0` | **REUSE AS-IS** | Runtime-dir/IPC/port-allocation plumbing for a long-lived helper process — only relevant if Zana runs a local daemon (desktop or dev mode) |
| `cli` | ✅ `@jini-ai/cli@0.3.0` | **REUSE WITH ADAPTATION** | Generic flag-parsing/daemon-URL-resolution/command-registry shell; explicitly "a first generic slice," most real commands still to be written |
| `memory` | ✅ `@jini-ai/memory@0.1.2` | **REUSE WITH ADAPTATION** | Markdown+YAML note store, not a vector store — useful for project-level "remembered instructions," not for RAG-style app memory |
| `capability-providers` | ✅ `@jini-ai/capability-providers@0.1.2` | **REUSE WITH ADAPTATION (immature)** | Auth/storage/payments/db/realtime ports exist, but the package's own README says "not been pressure-tested by a real product yet" |
| `admin` | ✅ `@jini-ai/admin@0.3.0` | **REUSE WITH ADAPTATION** | A *kit* for building an admin (ports, panel registry, route matching, presentational primitives) — **no `<AdminShell>` and no actual panels exist yet** |
| `ui` | ✅ `@jini-ai/ui@0.3.4` | **REUSE WITH ADAPTATION** | Large, genuinely product-neutral component/feature library (dialogs, settings-dialog shell, asset-tree file browser, HTML inline editor, srcdoc preview sandbox) — but it's OD-extraction debris, not a themed design system Zana's generated apps would use |
| `desktop-host` | ✅ `@jini-ai/desktop-host@0.1.2` | **NOT APPLICABLE (unless Zana ships desktop)** | Electron/Tauri port set — irrelevant to a web-first Lovable/Bolt clone; matches Zana's `apps/desktop` stub if that's ever built |
| `devops` (`./deploy`) | ✅ `@jini-ai/devops@0.3.1` | **REUSE AS-IS** | Real `DeployTarget` implementations for Vercel, Cloudflare Pages, Netlify, GitHub Pages + a guarded `deploy.publish` tool — this is close to a free "Deploy" button |
| `integrations` | ❓ not checked on npm (subpath package) | **REUSE WITH ADAPTATION** | `./composio` (tool-connector OAuth) and `./media-providers` (multi-vendor image/video/audio gen gateway) — optional, not core |
| `agent-plugins` | ❌ 404 — not published | **REFERENCE ONLY** | Implements the open Agent-Plugins spec (skills+MCP bundling) — relevant only if Zana wants a plugin/skill marketplace, not the core builder loop |
| `plugins` | private (`"private": true`) | **NOT APPLICABLE** | Explicitly "a reserved placeholder," no real exports, `./host` format not implemented anywhere |
| `cms` | ✅ `@jini-ai/cms@0.3.5` (local checkout at 0.3.4) | **REUSE AS-IS (CORRECTED — see §6)** | README says "Status: placeholder," but this is **stale and false as of HEAD** — the package has 9 fully-built domain modules and 68 test files. See §6. |
| `agentic` | ✅ `@jini-ai/agentic@0.3.0` | **REFERENCE ONLY (UNVERIFIED depth)** | Exports `./dom`, `./a2ui` — browser DOM-driving agent primitives; not deeply inspected this pass, flagged for a follow-up read if Zana wants agent-drives-browser QA of generated apps |
| `server` | ❌ 404 — not published, no README | **UNVERIFIED** | Referenced by other packages' READMEs (`createLocalNodeDaemon`) but not directly inspected; likely the "assembled preset" host, private/in-flux |

---

## 2. Answers to the specific questions

### Q1 — `packages/vibecoding`: is it a "prompt → app" loop?

**No — and this is the single most important finding for Zana.** `@jini-ai/vibecoding` (v0.3.0, unpublished) is a deliberately generic conversational-edit-loop **core**, not a file-tree/app builder. Its own README states plainly:

> `./node` (filesystem targets) and `./react` (chat + preview surface) are planned and **deliberately not present yet**.

The only concrete `EditTarget` implementation shipped is `./html` — a single-document HTML region parser/editor (`src/html/node/parse5-region-parser.ts`). The core loop (`applyEdits`, `correctionsFor`, snapshot/restore/validate) is well-designed and directly reusable *as a pattern* — every proposal gets an outcome, validation feedback closes the loop with the model, `listParts` is a scope allowlist — but Zana's actual unit of work (a multi-file React project, not a single HTML document) has **no existing `EditTarget` to plug in**. Zana would have to write its own filesystem/multi-file `EditTarget` from scratch, informed by this package's port shape but not accelerated by any of its code.

### Q2 — `packages/sandbox`: what isolation, and is it enough for untrusted AI-generated React?

**Real isolation, sufficient for the purpose, but only one of three planned backends exists.** `./e2b` wraps `@e2b/code-interpreter` — real remote Firecracker microVMs, ported and hardened from open-lovable's `SandboxProvider`/`E2BProvider` (shell-quoting every argument, binary-safe file I/O, a `DEFAULT_VITE_REACT_TEMPLATE`, bounded-timeout preview checks, guaranteed process teardown). This is a legitimate, self-hostable answer to "run untrusted AI-generated code with a live preview" — E2B microVM isolation is a standard, defensible choice for this exact use case.

Caveats:
- `./local` (spawn directly on the user's machine — needed for a desktop mode) and `./webcontainer` (in-browser, needed for a zero-backend preview) are **not built**. `./webcontainer` is explicitly blocked on WebContainers' commercial licensing.
- The package is **not published to npm** (`npm view @jini-ai/sandbox` → 404) — Zana can only consume it via a monorepo copy/vendor, not `npm install`.
- One assumption is explicitly flagged unverified against a live sandbox (`listFiles`'s path-absoluteness assumption in `wrap-e2b-sandbox.ts`).
- `mountFiles` is upsert-only, never delete-by-omission — a real constraint Zana's edit loop must design around (matches the file-tree `EditTarget` decision above).

### Q3 — `packages/agent-runtime`: providers and agent loop?

**Yes, and this is the strongest, most immediately reusable package for Zana's core generation engine.** Confirmed via `search_graph` (not just README): real per-provider tool-calling loops exist for all five major providers plus one aggregator — `runAnthropicToolTurn`, `runOpenAiToolTurn`, `runAzureToolTurn`, `runGoogleToolTurn`, `runOllamaToolTurn` (all in `src/providers/*.ts`), each with its own `*LoopExitReason` function, streaming (SSE for four of five; Ollama is NDJSON with its own decoder), and an auto-retry mechanism (`handleAutoRetryStart`/`handleAutoRetryEnd` in the ACP/pi-rpc event layer). `providers/types.ts` defines a `ConnectionTestProtocol` union covering `anthropic | openai | azure | google | ollama | senseaudio | aihubmix | bedrock` — i.e., BYOK connection-testing across 8 wire protocols.

Separately, `src/defs/*.ts` (24 definitions: claude, codex, copilot, cursor-agent, aider, amp, devin, opencode, qwen, kimi, etc.) plus `agent-protocol/acp` and `agent-protocol/pi-rpc` implement a **second** mode: driving external coding-agent CLIs as subprocesses over a JSON-RPC-ish transport. Tovu's own integration notes (see below) confirm this half "was flawless out of the box."

Bonus for Zana specifically: `src/craft/` (typography, color, motion, accessibility, forms, RTL, anti-AI-slop rulebooks) and `src/skills/` (160 ported Claude-format `SKILL.md` packages covering frontend design, shadcn-ui, web-clone, brand guidelines, etc.) are direct, low-effort wins for making Zana's generated UIs look less like generic AI slop — this is prompt-engineering leverage Zana would otherwise have to build from scratch.

### Q4 — `packages/admin` and `packages/ui`: is there a reusable admin?

**No finished admin exists in Jini — only a kit for building one.** `@jini-ai/admin`'s own README is unusually direct about this: 16 ports (identity, media, settings, forms, seo, database, members, auth, plugins, comments, ...), a panel registry (`resolvePanels`/`buildNav`/`buildAgentPageMap`/`matchRoute`), an `AdminTransport` abstraction, and a handful of presentational React primitives (`Sidebar`, `DataTable`, `RowMenu`, `ConfirmButton`, `ConfirmDialog`, `InteractiveHtmlEditor`) — but literally states: **"`<AdminShell>` and panels are not built yet."** There is no user list, no settings screen, no dashboard — those are exactly what a host (Tovu, or Zana) writes itself against the ports. `agentReachable` (explicit per-panel opt-in for AI-navigable admin surfaces) and the "permissions are UI affordance only, never the authz boundary" rule are both worth keeping regardless of what Zana builds.

`@jini-ai/ui` is the larger, generic half: it holds cross-product primitives extracted from Open Design's ~217-file component zone — buttons, dialogs, a full `settings-dialog` shell with 6 generic tabs, a genuinely reusable `asset-tree-browser` feature (tree view + breadcrumbs + toolbar + rename + clipboard + `FilePreviewPane`), an `html-editor` (click-to-edit inline HTML WYSIWYG), and `./renderers` (an `srcdoc` iframe-sandboxed preview renderer + `preview-modal-shell` + `annotation-canvas` for comment-pinning on a rendered preview — built for single-artifact preview, not a multi-file dev-server preview; that's `@jini-ai/sandbox`'s job). None of this is a themed design system for Zana's *generated* end-user apps — it's admin/product chrome for Zana's own builder UI.

**Not answering the Tovu half** of this question per your instruction — that's the other agent's scope.

### Q5 — file tree / code editor / project scaffolding / git sync / deploy?

Answered plainly, per package:

| Capability | Exists in Jini? | Where |
|---|---|---|
| File tree browser | **Yes** | `@jini-ai/ui`'s `asset-tree-browser` feature (tree, breadcrumbs, toolbar, rename, `FilePreviewPane`) — genuinely generic, browser-only ports |
| Code editor (syntax highlighting, Monaco/CodeMirror) | **No** | `rg` for `monaco`/`codemirror` across `packages/` found zero matches in product code (one unrelated DOM-driver hit in `agentic`). The only "editor" is `InteractiveHtmlEditor` — a WYSIWYG click-to-edit HTML surface, not a source-code editor |
| Project scaffolding from templates | **Partial** | `@jini-ai/sandbox/e2b`'s `DEFAULT_VITE_REACT_TEMPLATE` is one hardcoded starter, offered as "a convenience for hosts that want one, not part of the required adapter surface" — no template *registry* or multi-template scaffolding system exists (though `@jini-ai/registry`'s generic content-registry could be repurposed for this) |
| Git sync (commit/push/PR) | **No** | `rg` for `simple-git`/`isomorphic-git`/git-commit patterns found nothing. `@jini-ai/devops`'s `./source-control` subpath is explicitly listed as **"Reserved for repository, branch, commit, and pull-request operations"** — i.e., a named placeholder, not implemented |
| Deploy | **Yes, and mature** | `@jini-ai/devops/deploy` ships real `DeployTarget` implementations for **Vercel, Cloudflare Pages, Netlify, and GitHub Pages**, plus `naming.ts`, `tokens.ts`, `reachability.ts`, `redirect-guard.ts`, and a guarded `deploy.publish` tool. Published to npm (`@jini-ai/devops@0.3.1`). This is close to a drop-in "Deploy" button for Zana |

### Q6 — `tovu-learnings.md`: what would also bite Zana?

Read in full. Every finding below transfers directly because Zana, like Tovu, is a single-process product embedding Jini rather than running it as its own standalone desktop daemon:

1. **"No embed-into-an-existing-host path is documented" (the headline gap).** `createLocalNodeDaemon` opens its own Express app and TCP listener — wrong shape for a product with its own existing server. **This was resolved 2026-07-29**: `composeJiniKernel` now takes a caller-owned Express app and mounts routes without opening a second listener, with versioned capability profiles (`agent-core-v1`, `local-daemon-v1`) gating which route families/tools are active. Zana should build directly on `composeJiniKernel`, not rediscover this the hard way like Tovu did.
2. **Route activation used to be all-or-nothing (16 route families, no way to disable any).** Also resolved in the same pass — features are now capability-gated `Pack`s.
3. **Fixed, non-prefixable, unauthenticated route paths** (`/api/runs`, `/api/agents`, etc., hardcoded, no `{prefix}` option, no auth-hook slot in the deps shape) — **still an open gap** as of this doc. Zana will need to either accept Jini's path convention or wrap the app in a sub-router.
4. **No principal/context threading through the run lifecycle** — `RunStartContext` carries no host-supplied identity; Tovu had to build an `AsyncLocalStorage<Principal>` bridge itself. **Still open.** Zana will hit this too if it wants per-user auth on runs.
5. **`RunCreateRequest` has no prompt/history field** — resolved via a shared `encodeRunContextRef`/`decodeRunContextRef` helper in `@jini-ai/protocol`, not a wire-contract field. Use the helper rather than reinventing a base64 JSON blob.
6. **`@jini-ai/mcp`'s bin script isn't `require.resolve()`-able** through the package's `exports` map — a documented workaround exists (resolve `.` then `path.join(dirname, 'bin', 'serve.js')`), but it's still a footgun.
7. **node10 `moduleResolution` type friction** across `core`/`daemon`/`http-kit`/`protocol` — real if Zana's backend doesn't use `bundler`/`NodeNext` TS module resolution; ~400 lines of hand-written ambient `.d.ts` were needed for Tovu's actual usage footprint.
8. **`chat-react` ships zero CSS and no documented DOM structure.** Confirmed twice independently (this integration and an earlier Tovu one, six months apart) — every `jini-*` BEM class has to be reverse-engineered from compiled JS via `getComputedStyle`/DOM-walk. Two concrete layout traps are documented (a flex-direction default, a shrink-to-content composer). **Zana should budget real time for this**, not assume `@jini-ai/chat`'s React layer is drop-in-styled.
9. **What worked well, and is worth trusting:** `agent-runtime`'s registry + `resolveAgentLaunch` probing (near-zero code for accurate multi-CLI availability detection); `createAgentExecutor` (one call replacing ~150 lines of hand-rolled spawn/stream-parsing); `mcpJsonInjection` (verified live, real subprocess picked up the injected MCP config); the `ToolRegistry`/`ToolExecutor` split (handlers never publicly retrievable — a real security invariant); the chat-pane's runtime/agent-picker UI (three async functions from the host, polished picker for free).

### Q7 — `todo.md`: known-unstable areas Zana would inherit

Read in full, dated 2026-08-06 (an "unaudited/untested — complexity sweep" section, explicitly listed as "a known gap in verification, not a known-good area"):

- **Five `Object.prototype`-pollution-shaped lookup tables**, uncovered by tests against hostile keys (`__proto__`, `constructor`, `toString`, `valueOf`, `hasOwnProperty`): `agent-runtime/src/claude-stream.ts`, `agent-runtime/src/agent-protocol/pi-rpc/events.ts`, `daemon/src/agent-executor.ts`, `ui/src/react/components/Icon.tsx`, `providers/anthropic-messages.ts`. Low practical severity (needs an attacker-controlled discriminant string) but a real defect class.
- **`maxToolTurns: 0` with no `executeTool` behaves differently across all five providers** than before an extraction refactor — uncovered by tests.
- **`agent-runtime/src/providers/` leaks 76 symbols onto the published npm surface** via a wildcard `export *` — anything Zana imports from there may be an accidental, unstable public API rather than an intended one.
- **`acp/session.ts` (a 1,218-line closure→state-object rewrite) has never been smoke-tested against a live ACP/pi subprocess** — only verified by line-by-line reconstruction and pre-existing e2e tests. If Zana drives external coding-agent CLIs through this path, treat it as unverified in production.
- **`daemon/src/agent-executor.ts:1553`: `child.stdout.on('data')` has no try/catch.** Not reachable today, but a future parser change could crash the daemon on a malformed subprocess line.
- A flaky test in `agent-runtime/src/defs/__tests__/antigravity.test.ts` under full-suite load (timer-sensitive, not source-affecting).
- Test-quality of ~1,400 newly added tests from that sweep was explicitly never assessed — "nobody has diffed the modified test files for pre-existing assertions weakened or deleted."

None of these are blocking for Zana adopting the packages, but they mean **`agent-runtime` and `daemon` should not be treated as fully hardened** despite being the two most mature-looking packages by README quality.

---

## 3. Structural fit against Zana's actual chassis

Zana's `app-chassis/` (directory-listed only, not read) already shapes itself almost 1:1 onto Jini's package boundaries: `apps/{daemon,desktop,studio,web}` and `packages/{admin,ai,auth,cli,core,db,payments,plugins,storage,templates,themes,ui}`. Structural correspondence (not a verified content match):

- `packages/core` ↔ `@jini-ai/core` (DI/pack kernel)
- `packages/ai` ↔ `@jini-ai/agent-runtime` (+ `@jini-ai/vibecoding` for the edit loop, `@jini-ai/sandbox` for execution)
- `packages/admin`, `packages/ui` ↔ `@jini-ai/admin`, `@jini-ai/ui`
- `packages/auth`, `packages/payments`, `packages/storage` ↔ `@jini-ai/capability-providers`'s `AuthProvider`/`PaymentsProvider`/`StorageProvider` ports (immature, per README's own caveat)
- `packages/cli` ↔ `@jini-ai/cli`
- `packages/templates`, `packages/themes` ↔ `@jini-ai/registry`
- `apps/daemon` ↔ `@jini-ai/daemon` + `@jini-ai/http-kit` (via `composeJiniKernel`)
- `apps/desktop` ↔ `@jini-ai/desktop-host` (only if/when Zana ships desktop)
- `plugins/`, `skills/` ↔ `@jini-ai/agent-plugins`, `@jini-ai/agent-runtime/src/skills`
- `providers/supabase` — no Jini equivalent found; Supabase would be a new `capability-providers` adapter Zana writes itself

This is a strong signal Zana's chassis was scaffolded with Jini's package boundaries already in mind — worth confirming with whoever wrote the chassis.

---

## 4. Top 5 things Zana gets nearly free

1. **Multi-provider agent loop** (`agent-runtime`) — tool-calling, streaming, retry across Anthropic/OpenAI/Azure/Google/Ollama, plus 160 design/frontend Skills and craft rulebooks to fight AI-slop UI.
2. **Deploy** (`devops/deploy`) — real Vercel/Cloudflare Pages/Netlify/GitHub Pages targets, published to npm.
3. **Sandbox execution/isolation** (`sandbox/e2b`) — real E2B microVM isolation with a Vite+React template, ported and hardened from open-lovable.
4. **Run orchestration backbone** (`core` + `daemon` + `http-kit` + `protocol`) — DI kernel, run lifecycle, event log, tool-execution boundary, SSE, now embeddable into an existing Express app via `composeJiniKernel`.
5. **Chat UI + admin building blocks** (`chat` react layer, `ui`'s asset-tree-browser/settings-dialog/html-editor) — a working (if unstyled) chat pane and real, reusable admin-chrome primitives, not a finished screen.

## 5. Top 5 things Jini does NOT give Zana

1. **No multi-file/file-tree edit loop.** `vibecoding` only has a single-HTML-document `EditTarget`; Zana's core "prompt → multi-file React app" loop has to be built from scratch, informed by but not accelerated by vibecoding's code.
2. **No finished admin dashboard.** `admin` is ports + registry + a few components; `<AdminShell>` and every real panel (users, billing, projects) remain unbuilt.
3. **No code editor.** No Monaco/CodeMirror anywhere in the repo — only a WYSIWYG HTML click-editor, which is the wrong shape for viewing/editing generated source files.
4. **No git sync.** `devops`'s `./source-control` subpath is a named-but-empty placeholder; no commit/branch/PR capability exists anywhere.
5. **No project/template scaffolding system.** Only one hardcoded Vite+React starter exists as a convenience inside the sandbox package — no registry of starter templates, no scaffolding pipeline (though `@jini-ai/registry` could be repurposed to build one).

---

## 6. Jini cms/admin readiness as promotion targets

The user is considering moving Tovu's `/cms` and `/admin` code into Jini so both Tovu and Zana consume one shared copy. This section judges "is Jini ready to receive this?" for each package, inspected more closely than the rest of this report.

### `@jini-ai/cms` — README says placeholder; the source tree says otherwise

**Correction to §1's verdict table:** my first pass took the README's "Status: placeholder. No implementation yet." at face value and marked `cms` NOT APPLICABLE. That was wrong. Direct inspection of the source tree contradicts the README:

- **9 fully-built domain modules**, each following the same consistent shape (`types.ts`, `ports.ts`, `*-service.ts`/`write-service.ts`, `lifecycle*.ts`, `agent-tools.ts`, `tool-registrations.ts`, `repo.memory.ts`, `__tests__/`): `content-types`, `entries`, `identity`, `media`, `navigation`, `presentation`, `settings`, `taxonomy`, `workspace`.
- **68 test files** (vs. 15 in `admin`, for scale).
- `identity` alone is a real admin-user system: auth service, CRUD service, grant/permission service with migrations, password policy, seeding, username rules — not a stub.
- `media` has a real blob store (fs + memory backends), GC with locking, an image transformer backed by `sharp`, content-type sniffing, and a rendition service.
- `settings` ships **19 language dictionaries** for a settings-dialog UI and a full definition lifecycle (deprecate, tombstone, rename, retype).
- **Published to npm as `@jini-ai/cms@0.3.5`** (ahead of the local checkout's `0.3.4`) — this is a real, released package, not vaporware.
- **45 commits** touching `packages/cms`, the two most recent of which (`a93e7b62 fix(cms): thread entityType through entries/content-types authorize chokepoints`, `7ca73018 fix(navigation): replace menu-item url-target scheme denylist with an allowlist`, and the HEAD commit itself `cadcb4bd refactor(navigation): promote isAllowedHref to the package's public surface`) are dated to the same session as this report's HEAD — this package is being actively developed *right now*, not abandoned mid-scaffold.

**Direct proof this is a Tovu→Jini promotion already in progress, not a hypothetical:** source comments inside `cms` name Tovu explicitly as the origin and as an existing consumer:
- `navigation/menu-service.ts:124`: *"Tovu already depends on `@jini-ai/cms`, not [the reverse]"*
- `navigation/index.ts:76-79`: references "Tovu's own render-time `safeHref`" and a `check:boundaries` lint rule that blocks Tovu call sites from bypassing this package's version
- `settings/dictionaries/index.ts:7`: *"domain owner shared across every host (**Tovu, Zana, ...**)"* — Zana is named explicitly as an intended future consumer, in code that already exists
- `identity/admin-crud-service.ts:195`: references `TOVU_ADMIN_RESET_PASSWORD`, a Tovu-side env var this Jini code coordinates with

**What the README got right, just wrote at the wrong time:** the package genuinely started as an empty placeholder (created 2026-08-02, first commit `7613e0d7`), and its "Port inventory" section is a real plan — `post`, `seo`, `comments`, `forms`, `redirects`, `widgets`, `newsletter`, `members` are listed as domain modules to port and **do not exist yet** in the source tree (confirmed: no such directories under `src/`). So the README is not entirely fiction — roughly half the planned domain modules really have shipped since it was written, and the other half really are still pending. The bug is that nobody updated the README (or the "Notes for the first real commit" section, which still tells the next person to delete `CMS_CORE_LAYER`/`CMS_SERVER_LAYER` layer markers and add coverage thresholds — both still outstanding: the markers are still in `src/server/index.ts` and `vitest.config.ts` still says "No thresholds yet") after the first several ported modules landed.

**Verdict: READY, with a paperwork debt.** `cms` is a coherent, tested, actively-maintained, already-partially-populated home for exactly this kind of promotion — in fact the mechanism (`git mv` tests, port kernel first, then domain modules independently since "domain modules essentially never co-change with each other") is already documented and has already been exercised for `identity`/`navigation`/`media`/`settings`/`taxonomy`/`workspace`/`entries`/`content-types`. Whatever Tovu CMS code remains unported most likely maps onto the still-empty `post`/`seo`/`comments`/`forms`/`redirects`/`widgets`/`newsletter`/`members` slots the README already named. **Before trusting this package's own docs for anything else, re-verify against the source tree** — this is a live instance of doc/reality drift, not a one-off.

### `@jini-ai/admin` — genuinely a Slice 1, README matches reality

Unlike `cms`, `admin`'s README (§2/Q4 above) checks out against the source tree: it claims "`<AdminShell>` and panels are not built yet," and indeed no such files exist. 15 test files (core: 6 — manifest, permissions, routing, transport, database-gated, recovery-gated; react: 9 — the presentational primitives and two hooks). 20+ recent commits show continuous, real activity: `DataTableSortState` typing fixes, click-to-sort on `DataTable`, `agentHandle` added to `ConfirmDialog`/`RowMenu` so an AI agent can complete destructive confirmations or reach row actions, accordion nav-section grouping, Composio moved out to `@jini-ai/integrations` (2026-08-01), and a prior monorepo-wide "reduce cyclomatic + cognitive complexity to ≤10" sweep across 9 batches.

Two `refactor/*` branches touching admin exist on `origin` but are **not currently in-flight**: `refactor/jini-admin-extraction` is 0 commits ahead of HEAD / 177 behind (fully merged, stale branch ref — this is also the branch name the `todo.md` complexity-sweep audit was run against, confirming that sweep's changes are already in mainline `general-work`, not sitting unmerged). `refactor/admin-react-to-ui` is a single unmerged commit from 2026-08-03 ("move generic chrome out of admin/react into `@jini-ai/ui`") that appears to have been superseded by later mainline commits doing similar boundary work differently (e.g. `ebd7adc8 feat(ui,admin): add interactive-ui registry, a2ui surface, and html-editor`). **Net: no live, actively-diverging branch would collide with a promotion PR opened today** — but the admin/ui boundary has moved at least three times in the last month (Composio out to `integrations`, chrome partially into `ui`, `InteractiveHtmlEditor` now sourced from `@jini-ai/ui/html-editor`), so a promotion plan should re-check current package boundaries at merge time, not just at planning time.

**Is `admin` a coherent landing spot, or would Tovu's code collide with a different existing design?** Coherent — deliberately so. `admin`'s ports were extracted *from* what all the evidence points to being Tovu's own admin API client (the `AdminIdentityPort` doc comment: "the largest coherent generic group in the corpus (17 of `api.ts`'s 134 methods)" — this is the same "1,548-line API client with 134 methods" the package's own top-level README says it was extracted from). `AdminMenusPort`'s `AdminMenuTarget` type explicitly keeps `entryRef`/`termRef` variants because they are "the reference implementation's own vocabulary for its content system" — i.e., exactly `cms`'s `entries` and `taxonomy` modules. So the two packages are already designed as a matched pair: **`admin` = generic ports/panel-registry/UI kit; `cms` = the one real content-model implementation that fills those ports in.** Promoting more Tovu admin/CMS code should mean: domain/content logic → `cms`, generic ports/panels/presentational components → `admin`, with `cms`'s services acting as the concrete adapter behind `admin`'s abstract ports. This is not a collision risk; it's the seam the packages were already cut along.

**One real overlap to watch, not a collision:** `cms/identity` (operator/admin-user auth, roles, policies, password) and `capability-providers/AuthProvider` (a generic end-user auth port) look adjacent but are different concerns by design — `admin`'s own `AdminIdentityPort` doc calls this out explicitly ("operator users... and members... are distinct populations with distinct lifecycles"). Whoever plans the promotion should keep that split intact rather than merging Tovu's admin-user auth into the generic `capability-providers/AuthProvider` port meant for a Zana-generated app's own end users.

### Point 3 — is either package's API "still actively moving" such that promoting into it now is premature?

- **Not `admin` or `cms` themselves by name.** `todo.md`'s "known gap in verification" list (5 `Object.prototype`-shaped lookup tables, the 76-symbol `agent-runtime/providers` barrel leak, `acp/session.ts` never smoke-tested, the unguarded `agent-executor.ts:1553` stdout handler) names files in `agent-runtime`, `daemon`, and `ui/src/react/components/Icon.tsx`, `providers/anthropic-messages.ts` — **none of the flagged files are inside `admin` or `cms`.** `admin`'s react layer does depend on generic `@jini-ai/ui` (which includes the flagged `Icon.tsx`), so that specific defect is a transitive, low-severity exposure, not a defect in admin's own code.
- **`cms/navigation`'s public surface changed in the commit that is HEAD itself** (`isAllowedHref` promoted to public, a URL-scheme denylist replaced with an allowlist one commit earlier) — this is a security-relevant surface that is actively settling. Fine to promote against, but promote against current HEAD, not a cached snapshot, and re-check this specific file at merge time.
- **`admin`'s package-boundary (not its API surface) has moved three times in a month** (see above) — the risk here is architectural churn (which package a given piece of code should live in), not API instability within a given package.
- **Overall:** neither package is "premature" for promotion in the sense of being unstable scaffolding — both are real, tested, and released. The actual risk is doc drift (`cms`'s README) and boundary churn (`admin`↔`ui`↔`integrations`), not code immaturity.

**UNVERIFIED / flag for follow-up:** `agentic` package's `./dom`/`./a2ui` exports (browser-driving agent primitives — could matter for automated QA of generated apps, not inspected this pass); `integrations/media-providers`'s depth (multi-vendor image/video/audio gen — could matter if Zana's generated apps want AI media); whether `@jini-ai/server` (404 on npm, no README) is the actual "assembled preset" package referenced by other READMEs or something else entirely.
