# Swarm Consensus Debate — "WordPress for specialized web apps"

**Date:** 2026-06-26
**Format:** 3-round debate across three frontier models, cross-pollinated each round.
**Peers:** `claude-opus-4-8` (Claude CLI) · `Gemini 3.1 Pro (High)` (via Antigravity `agy`) · `gpt-5.5` (Codex CLI, no-tools — its web_search crashes).

> ⚠️ Temporary home. This is a raw research archive, not permanent docs. Move the
> distilled conclusions into the prototype repo's `docs/decisions/` (ADRs) once it
> exists, then this folder can be deleted.

## Files
- `debate-round{1,2,3}-peer-prompt.md` — the exact prompt each round (what the peers were asked).
- `round{N}-{claude,gemini,codex}.txt` — each peer's raw answer that round.

## Round map
- **R1** — open critique: what's missing, how to structure, prior art.
- **R2** — cross-examination + author constraints (SQLite/OSS, Turso vs PocketBase, local-binary-vs-desktop, BYOK) + critique of the author's "product OS" design.
- **R3** — adversarial red-team: the flexibility paradox, one-runtime-4-shapes leak, SQLite single-writer, security compounding, OSS monetization, MCP-as-adapter, routing prior-art (Onlook/AnythingLLM/Open WebUI).

## Headline conclusions (unanimous unless noted)
1. **Rigid core, flexible edges.** "Adapters at every layer" is an anti-pattern. Clean ports = LLM/payments/storage/email. NOT ports = DB (capability profile), UI platform (a renderer = a new product), plugins (a public ABI + security boundary). Rigid: one UI (React), one default engine (SQLite/libSQL), the app-graph/IR shape, the constrained-tool vocabulary.
2. **DB:** SQLite/libSQL default (zero-install OSS win); transparent SQLite→Postgres swap is a myth — Postgres is a later *capability profile*, not an enum. libSQL > PocketBase (PocketBase is a 2nd kernel). SQLite single-writer needs a serialized write coordinator once an AI agent writes migrations.
3. **Runtime = a single-site "cell" everywhere.** CLI runs one cell, desktop supervises N, hosted schedules many. ~50–70% shared kernel, not 90%. Decide tenant-context propagation day one.
4. **Security is architectural, not policy.** local binary + plugins + AI codegen + secrets + plugin MCP tools = prompt-injection→exfiltration. Broker must *execute* privileged calls, never hand out raw keys; sandbox plugins; allow-list MCP tools per app.
5. **Monetization ≠ "Vercel hosting"** (self-host is too easy). Money = AI-credit gateway margin + marketplace take-rate + team/governance + managed fleet/security.
6. **MCP/A2A/AG-UI = adapters**, never core. Core owns a stable internal tool interface.
7. **Manifest↔code gap (the live disagreement, unresolved):** IR-first (Codex) vs AST/code-first (Gemini, per Onlook) vs Codex's 4-tier ownership model (managed IR / source-backed visual / opaque custom / ejected). This is the real product risk.
8. **Wedge:** paid membership / professional directory first; marketplace last.
9. **Validate next:** build the membership/directory site with a *bespoke* checkout flow, then have AI modify+upgrade it through the managed model + a visual edit + an ejected node. If humans must hand-edit generated code, it's a CRUD generator.

## Routing stack (web-grounded)
`AI Change Orchestrator → in-process Filter chain (Open-WebUI-Functions concept; Pipelines are now legacy) → capability route planner (separate model roles, AnythingLLM workspace-scoped config) → Vercel AI SDK provider driver → optional LiteLLM/OpenRouter gateway+meter`.
