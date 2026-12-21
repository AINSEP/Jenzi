# Historical backlog

For current work, use the private lessons tracker (JPL); see CLAUDE.local.md.

## Current modular app integration

- [x] Rename the coding workspace from `apps/studio` to `apps/vibecoding`, with a
      compatibility redirect for old `/studio` links.
- [x] Let the desktop project window switch between Admin and Vibecoding, with
      the rendered Website available as a fullscreen Vibecoding Preview.
- [x] Proxy the current Admin app through each project's `/admin/*` routes in the
      Desktop development loop.
- [x] Refresh Jenzi Admin from the latest Tovu Admin while retaining Jenzi's mock
      backend, entity screens, and local Jini adapters.
- [x] Make Vibecoding use the current Tovu Admin visual language: shared neutral
      surfaces, typography, borders, selection states, and burnt-orange actions.
- [ ] Replace the per-project Admin placeholder with a project-backed Admin
      service and data boundary.
- [ ] Define a project capability manifest so Desktop discovers Admin and
      Vibecoding URLs plus preview health instead of assembling hard-coded surfaces.
- [ ] Add swappable React, Vue, and Angular runtime adapters behind one
      Vibecoding runtime contract.
- [ ] Package Admin and Vibecoding with Desktop so production does not depend on
      source-tree Vite servers.
- [ ] Extract shared design tokens so Admin, Desktop, and Vibecoding stay aligned
      without copying CSS.
- [ ] Add an Electron end-to-end smoke test for project lifecycle, switching
      between both project apps, and fullscreen Preview.
- [ ] Split the Admin and Vibecoding production bundles by route/feature.

## Reference repos to index + graph-analyze

Pipeline per repo (see memory `reference-repo-analysis-workflow` / `other_repos/README.md`):
1. `index_repository` via codebase-memory MCP (moderate mode).
2. Graph-query the key surfaces (admin/extensibility/access/AI), validate against source.
3. Record reusable lessons from the repository in JPL.
4. Update `other_repos/README.md` → "Last analyzed".

### Pending — AI-app references (new)
- [ ] **open-webui** (`other_repos/open-webui`, 158 MB) — self-hosted LLM chat UI (Svelte). Lens: chat/RAG/model-management surface.
- [ ] **anything-llm** (`other_repos/anything-llm`, 28 MB) — all-in-one RAG + agents + workspaces. Lens: agent/workspace model.
- [ ] **dify** (`other_repos/dify`, 91 MB) — LLMOps platform, visual agent/workflow builder. Lens: agent/workflow orchestration.

### Parked
- [ ] **open-saas** (`other_repos/open-saas`, 183 MB) — full-stack SaaS template (Wasp). Lens: auth/billing/admin dashboard. *(Skipped this round — confirm whether to do it.)*

## Done (for reference)
- [x] open-design — `open-design-learnings.md` (prior)
- [x] payload — graph-indexed (45k nodes) → `payload-learnings.md`
- [x] directus — graph-indexed (73.7k nodes) → `directus-learnings.md`
- [x] wordpress — graph-indexed (49.8k nodes) → `wordpress-learnings.md`

## Research: pick the CodeBase Analyzer backend
Downloaded 4 candidates to `codebase-analyzer-candidates/` (see its README for the full
research checklist). Currently using codebase-memory-mcp.
- [ ] Evaluate **graphify** (72.7k★), **understand-anything** (68.4k★, LLM prose summaries),
      **codegraph** (55.1k★, local semantic), **serena** (25.8k★, symbol-level editing).
- [ ] Decide: keep codebase-memory-mcp for structure + ADD understand-anything for prose, or switch to codegraph.
- [ ] Trial top pick on one repo in `other_repos/` (e.g. directus); compare retrieval quality + token cost.

## Themes — articles to write (so AI can build bespoke on-brand pages)
Full checklist drafted: `ADS-memory/reference/theme-authoring-articles.md`.
- [ ] Write the **design-system articles first** (tokens, primitives, theming) — critical foundation.
- [ ] Then nav/chrome, auth (social + passkey + password), marketing pages, app shell, system pages.
- [ ] **Decide:** single opinionated default theme vs. multi-theme token contract from the start.

## Creation studio ("Create" hub) — extension ecosystem
Vision + full creatable taxonomy: `ADS-memory/reference/creatable-artifacts.md`.
- [ ] Design the **unified manifest + contract** (one base, per-kind extension; Directus-style).
- [ ] Spec the "Create" hub UX (navbar entry → studio → scaffold/preview/sandbox-test/publish).
- [ ] Decide creatable-kind priority for v1 (likely: theme, page, resource, action, plugin-bundle).
- [ ] Hosted **store**: review/signing/versioning/install-isolation/monetization.
- [ ] **Decide:** non-coder (AI-scaffolded) vs developer (code+manifest) studio tier — or both.
- [ ] Route formalization through System Design / Software Architect.

### create-* skill family (LATER — do not build yet)
A family of **`create-theme`, `create-plugin`, `create-<kind>` skills** (SKILL.md, auto-discovered
like open-design's skills) that the AI sees and uses to **help the user author** a creatable, then
**run checks when the user is done**.
- [ ] Define the **shared create-* protocol** all skills follow: discover → guide/scaffold (manifest
      + `tools.ts`) → preview → **validation checks** → publish-to-store.
- [ ] Per-kind checks, e.g. theme = design-token binding intact; plugin = manifest valid + `tools.ts`
      policy-gated (default-deny) + sandbox-safe; resource = schema/migration valid.
- [ ] Write `create-theme` and `create-plugin` first, plus a `create-*` template for new kinds.
- [ ] Decide where they ship (likely `skills/` at the repo root) once the runtime/contract exists.

## Open design decisions (recommended, not yet confirmed by user)
- [ ] SQLite stack: **Drizzle + libSQL** (better-sqlite3 desktop fast-path).
- [ ] Vector search: **libSQL native vectors**, or **sqlite-vec** (avoid sqlite-vss).
- [x] Capability unit named **`tools.ts`** (not `actions.ts` — avoids Next.js Server Actions collision; "Action" ok as UI label).
- [ ] `tools.ts`: rich co-located descriptions; index summary/keywords, lazy-load schema.
- [ ] `tools.ts` auth: each tool declares a capability/policy; **default-deny**; enforce server-side at the boundary for all callers (UI/REST/CLI/MCP); field+row projection per actor allowed-map.
