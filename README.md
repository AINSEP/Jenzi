# Zana

Zana takes [Tovu](../Tovu)'s shape — a CMS/website product: public site, per-site
admin, content model — and adds a **Studio** where people vibe-code apps, wired to
[Jini](../Jini)'s adapters, managed through a port of Tovu's admin.

## Apps

- `apps/admin` — Zana's admin, ported from Tovu's admin (`@zana/admin`).
- `apps/studio` — the vibe-coding Studio, built on Jini's agentic/chat/vibecoding
  packages (`@zana/studio`). Talks to `apps/server` over `/api`.
- `apps/server` — Zana's server host, built on Jini's `@jini-ai/server` daemon
  preset (`@zana/server`).

There is a fourth, `apps/desktop` — an Electron shell that finds or starts the
daemon (`@zana/desktop`).

All of them depend on Jini's `@jini-ai/*` packages (agent runtime, protocol, UI,
chat, server, vibecoding) rather than reimplementing that layer. Four of those
are **not on the public registry** — `@jini-ai/server`, `@jini-ai/vibecoding`,
`@jini-ai/sandbox` and `@jini-ai/tokens` all 404 — which is why the sibling
checkout below is a hard requirement and not a convenience.

This is early, active work — the three apps above are still being wired
together end to end.

## Prerequisites

**A sibling Jini checkout is required.** Zana consumes Jini from a working copy
next to it, not from the registry. Clone `Jini` so that it and `Zana` share a
parent directory, and build its packages — Zana resolves `dist/`, so an unbuilt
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
- **`link:` carries no version range.** Zana resolves whatever the checkout has,
  so the manifests no longer record which `@jini-ai/*` version Zana was written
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
pnpm --filter @zana/server dev   # http://localhost:5473
pnpm --filter @zana/admin dev    # http://localhost:5373
pnpm --filter @zana/studio dev   # http://localhost:5273 (proxies /api to :5473)
pnpm --filter @zana/desktop dev  # builds, then launches the Electron shell
```

Studio expects the server to be up: it proxies `/api` to :5473 and attaches the
daemon's bearer token in the dev server, so the browser never holds it. Starting
Studio first is fine — the resulting 401s are the honest signal that no daemon is
listening yet.

## Checks

```bash
pnpm test        # vitest, repo-wide
pnpm typecheck   # every app
```

## Known rough edges

- **`pnpm typecheck` fails.** `apps/admin` has three pre-existing `TS2345`
  errors (`AssistantDock.hooks.tsx`, `EmbedInsertControl.tsx`,
  `WidgetPickerDialog.tsx`). They are a known, accepted baseline, not new
  breakage; `apps/server`, `apps/studio` and `apps/desktop` are clean.
- **The Electron binary downloads on first launch, not at install.**
  `electron@43` dropped its postinstall hook, so the first
  `pnpm --filter @zana/desktop dev` pauses to fetch it.

## License

Apache License, Version 2.0 — see [`LICENSE`](LICENSE). Zana ports and depends on
code from Tovu and Jini, both also Apache-2.0; see [`NOTICE`](NOTICE) for
attribution.
