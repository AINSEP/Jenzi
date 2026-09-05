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

All three depend on Jini's `@jini-ai/*` packages (agent runtime, protocol, UI,
chat, server, vibecoding) rather than reimplementing that layer. Note that not
all of them are on the public registry — `@jini-ai/server` and
`@jini-ai/vibecoding` are unpublished at the time of writing — which is why the
sibling checkout below is a hard requirement and not a convenience.

This is early, active work — the three apps above are still being wired
together end to end.

## Prerequisites

Zana consumes Jini from a **sibling checkout**, not from the registry — clone
`Jini` next to `Zana` so the two share a parent directory, and build its
packages. The `@jini-ai/*` versions in each app's `package.json` describe what
Zana is written against; the local links are what dev actually resolves.

Each app links itself with its own script, because the links live in gitignored
`node_modules` and so do not survive a clone:

```bash
./apps/server/setup-links.sh        # re-runnable; warns if a Jini package is unbuilt
```

`apps/admin` and `apps/studio` are already linked in a working checkout.

## Run

Each app runs independently in dev:

```bash
pnpm --filter @zana/server dev   # http://localhost:5473
pnpm --filter @zana/admin dev    # http://localhost:5373
pnpm --filter @zana/studio dev   # http://localhost:5273 (proxies /api to :5473)
```

## License

Apache License, Version 2.0 — see [`LICENSE`](LICENSE). Zana ports and depends on
code from Tovu and Jini, both also Apache-2.0; see [`NOTICE`](NOTICE) for
attribution.
