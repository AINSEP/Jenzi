# Jenzi

Jenzi is a workspace for building and running apps with coding agents. It
combines Tovu's shape for apps and per-app administration with Jini's published
agent, server and UI packages.

The live app is [`apps/shell`](apps/shell), including the Electron launcher,
browser UI and local server. Product capabilities are private workspace
packages under [`features/`](features).

## Setup and run

Use Node.js 24 and the pnpm version pinned in `package.json`. From the repo root:

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev       # launches the desktop shell, the same as pnpm desktop
pnpm browser   # starts the same shell in the browser without Electron
```

The shell normally serves at `http://127.0.0.1:5410`. For a separate development
instance, set `JENZI_PORT`, a matching `JENZI_PORT_RANGE`, and a separate
`JENZI_SHELL_DATA_DIR`. Set `JENZI_CDP_PORT=off` to turn off Electron's DevTools
listener. The first desktop launch downloads the pinned Electron binary if it
is not already installed.

The shell and features consume published `@jini-ai/*` packages. CI also builds
the pinned sibling Jini checkout and checks out the reviewed Jini plugin
fixtures, as specified in [the CI workflow](.github/workflows/ci.yml).

## Checks

```bash
pnpm test
pnpm -C apps/shell exec tsc --noEmit
pnpm -s jenzi:boundaries:ci
```

## License

Apache License, Version 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE) for
license and upstream attribution.
