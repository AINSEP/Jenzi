# Jenzi

Jenzi takes [Tovu](../Tovu)'s shape — a CMS/website product: public site, per-site
admin, content model — and adds a **Vibecoding** where people vibe-code apps, wired to
[Jini](../Jini)'s adapters, managed through a port of Tovu's admin.

## Apps

- `apps/admin` — Jenzi's admin, ported from Tovu's admin (`@jenzi/admin`).
- `apps/desktop` — the Electron project manager and app switcher (`@jenzi/desktop`).
- `apps/server` — Jenzi's server host, built on Jini's `@jini-ai/server` daemon
  preset (`@jenzi/server`).
- `apps/vibecoding` — the coding workspace, built on Jini's agentic/chat/vibecoding
  packages (`@jenzi/vibecoding`). Talks to `apps/server` over `/api`.

All of them depend on Jini's `@jini-ai/*` packages (agent runtime, protocol, UI,
chat, server, vibecoding) rather than reimplementing that layer. Four of those
are **not on the public registry** — `@jini-ai/server`, `@jini-ai/vibecoding`,
`@jini-ai/sandbox` and `@jini-ai/tokens` all 404 — which is why the sibling
checkout below is a hard requirement and not a convenience.

This is early, active work — the four apps above are still being wired
together end to end.

## Prerequisites

**A sibling Jini checkout is required.** Jenzi consumes Jini from a working copy
next to it, not from the registry. Clone `Jini` so that it and `Jenzi` share a
parent directory, and build its packages — Jenzi resolves `dist/`, so an unbuilt
Jini fails at import, not at install:

```bash
git clone <jini-remote> Jini && cd Jini && pnpm install && pnpm -r run build
```

Every `@jini-ai/*` dependency in this repo is declared with pnpm's `link:`
protocol pointing at `../../../Jini/packages/<name>`, so the links are created by
`pnpm install` rather than by a side script. Two things follow from that, both
deliberate:

- **The sibling path is the contract.** It is written into each app's
  `package.json`. A Jini checkout somewhere else needs those paths edited; there
  is no environment override.
- **`link:` carries no version range.** Jenzi resolves whatever the checkout has,
  so the manifests no longer record which `@jini-ai/*` version Jenzi was written
  against. This matches what dev already resolved — the previous version ranges
  were not what got loaded.

pnpm is the only package manager used here. The root `packageManager` field pins
`pnpm@9.0.0`, so corepack fetches the matching version. **Do not run `npm install`
inside an app** — it replaces the Jini links with registry copies, and the four
unpublished packages above will 404.

## Setup

One install, from the repo root, links all four apps:

```bash
pnpm install
```

## Run

Each app runs independently in dev:

```bash
pnpm desktop                       # complete Desktop launch from the repo root
pnpm --filter @jenzi/server dev   # http://localhost:5473
pnpm --filter @jenzi/admin dev    # http://localhost:5373
pnpm --filter @jenzi/vibecoding dev   # http://localhost:5273 (proxies /api to :5473)
pnpm --filter @jenzi/desktop dev  # same Desktop launch, from its workspace package
```

`npm run desktop` also works from the repo root. The Desktop launcher builds its
main process and preload, starts the renderer on `:5573` and Admin on `:5373`,
waits for both to answer, then opens Electron. Each running project proxies its
`/admin/*` routes to that Admin server, matching Tovu's same-origin development
flow. Closing Electron also stops the development servers the launcher started.

Vibecoding expects the server to be up: it proxies `/api` to :5473 and attaches the
daemon's bearer token in the dev server, so the browser never holds it. Starting
Vibecoding first is fine — the resulting 401s are the honest signal that no daemon is
listening yet.

In the desktop app, open a running project and switch between **Admin** and
**Vibecoding**. The `/vibecoding` route starts a dedicated UI instance connected to
that project's server; switching views keeps each visited app mounted. Vibecoding's
Preview tab renders the generated site and can expand to fill the workspace. Old
`/studio` links redirect to `/vibecoding`.

The four app folders describe the workspace: desktop hosts the switcher, server
provides the backend, and vibecoding is the section currently being developed.
The product direction is one window with Admin and Vibecoding apps, with the
rendered Website living in Vibecoding's fullscreen-capable Preview. The workspace
will support raw React, Vue, and Angular apps. Jenzi Admin tracks
the current Tovu Admin while keeping Jenzi-specific ports and mock data; framework-
specific runtime support is subsequent work.
The per-project Admin view is attached to the current Admin development server;
its data transport is still Jenzi's in-memory mock rather than a project-backed
CMS service. Packaged desktop delivery of Admin and Vibecoding remains future
work; the current routes launch or proxy Vite from source.

## Checks

```bash
pnpm test        # vitest, repo-wide
pnpm typecheck   # every app
pnpm --filter @jenzi/desktop typecheck:renderer
```

## Known rough edges

- **The Admin and Vibecoding production bundles need code splitting.** Both
  currently build successfully, but their main JavaScript chunks exceed Vite's
  500 kB warning threshold.
- **The Electron binary downloads on first launch, not at install.**
  `electron@43` dropped its postinstall hook, so the first
  `pnpm --filter @jenzi/desktop dev` pauses to fetch it.

## License

Apache License, Version 2.0 — see [`LICENSE`](LICENSE). Jenzi ports and depends on
code from Tovu and Jini, both also Apache-2.0; see [`NOTICE`](NOTICE) for
attribution.
