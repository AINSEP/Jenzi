# app-chassis (working name)

Open-source, batteries-included **app chassis** — a pre-wired product where AI edits
structured intent instead of an empty repo. One TypeScript runtime, reused across a
single site, a desktop app managing many projects, and hosted. React UI, SQLite/libSQL
default, plugins, themes, MCP/AI built in.

> Working name only — rename freely. Decisions behind this layout live in
> `ADS-project-knowledge/reports/swarm-debate-2026-06-26/`.

## Core principles (from the design debate)
- **Rigid core, flexible edges.** Clean ports = LLM / payments / storage / auth-provider.
  NOT swappable: the UI platform (React) and the DB *behavior* (capability profiles, not a transparent swap).
- **Capability ports + providers.** A provider declares which capabilities it implements
  (`sqlite` → `db`; Supabase → `db`+`auth`+`storage`+`realtime`). See `packages/core/src/ports.ts`.
- **`actions.ts` in every package.** Each domain registers its AI-callable tools, so a user
  can drive everything from chat ("add a field to members", "switch the theme").
- **Don't overload the LLM with tools.** The model gets only `search_tools` + `call_tool`
  and discovers the rest via the `ToolRegistry`. See `packages/core/src/tools.ts`.
- **MCP / AG-UI / A2A are transports (adapters), never core.**

## What's built (prototype slice)
- `packages/core` — capability ports, provider registry, app manifest (`defineApp`), `ToolRegistry`.
- `packages/db` — SQLite provider implementing `DbPort` + `actions.ts` (ensureTable, addField, list, insert).
- `packages/ai` — the `search_tools` / `call_tool` meta-tools + a BYOK gateway stub.
- `apps/daemon` — boots the cell, materializes a **member directory** app, serves HTTP.

Stubbed/empty (next): `apps/web` (Next.js, SSR/SEO product), `apps/studio` (Vite builder UI),
`apps/desktop` (Electron), `packages/{auth,storage,payments,ui,admin,themes,plugins,cli}`,
`providers/supabase`.

## Run
```bash
pnpm install
pnpm dev          # starts the daemon on http://localhost:4000
```
Then:
```bash
curl localhost:4000/capabilities                 # [{ capability: "db", provider: "sqlite" }]
curl 'localhost:4000/tools/search?q=add%20a%20field'   # tool discovery (what the LLM does)
curl -X POST localhost:4000/call -d '{"name":"db.insert","input":{"resource":"member","values":{"name":"Ada","email":"ada@x.com"}}}'
curl localhost:4000/member                        # list rows
```

## Layout
```
apps/      web (Next.js) · studio (Vite) · daemon · desktop (Electron)
packages/  core · db · auth · storage · payments · ai · ui · admin · themes · plugins · cli · templates
providers/ supabase (multi-capability adapter)
plugins/   <name>/ plugin.json · server.ts · ui.tsx · permissions.json
themes/    <name>/ theme.json · tokens.ts · layouts/
skills/    <name>/ SKILL.md · examples/ · tests/
```
