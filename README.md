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

Zana consumes Jini from a **sibling checkout**, not from the registry — clone
`Jini` next to `Zana` so the two share a parent directory, and build its
packages. The `@jini-ai/*` versions in each app's `package.json` describe what
Zana is written against; the local links are what dev actually resolves.

Each app links itself with its own script, because the links live in gitignored
`node_modules` and so do not survive a clone:

```bash
./apps/server/setup-links.sh        # re-runnable; warns if a Jini package is unbuilt
```

**A fresh clone does not currently reach a running app.** This is known and
tracked; do not read the Run block below as a working recipe yet. What breaks,
in order:

1. There is no `pnpm install` step anywhere in this README, and without one
   every command below is `vite: command not found`.
2. `apps/desktop` pins `@jini-ai/desktop-host@^0.3.0`, whose latest published
   release is `0.1.2`. That fails the install for the **whole workspace**, not
   just that app — excluding the project with `--filter` does not help, pnpm
   still resolves it.
3. The four unpublished packages above cannot be fetched from the registry, so
   they need the `link:` protocol rather than a version range.
4. Only `apps/server` and `apps/desktop` have a `setup-links.sh`. There is no
   scripted path to a linked `apps/studio` or `apps/admin`.
5. `apps/admin/src/styles.css` imports `@jini-ai/tokens` three times and no
   `package.json` in this repo declares it. It resolves in an existing checkout
   only because of a hand-made symlink that no script creates.

The fix for 2–5 is one change — the pending pnpm consolidation, which moves the
unpublished packages onto `link:` so a single `pnpm install` links all four
apps.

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
