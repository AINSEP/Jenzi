# ADR-0001 — Rigid core, flexible edges: adopted from `@chassis/core`, implemented in Jini

- **Status:** Accepted
- **Date:** 2026-09-05
- **Scope glob:** `apps/**`, `features/**`, `packages/**`, `pnpm-workspace.yaml`
- **Amended:** 2026-12-07, feature packages and enforcement clarified below
- **Supersedes:** the code in `packages/{core,db,ai}` and `apps/daemon` (deleted this date)
- **Decided by:** Refactor Agent, executing `12-server-reuse-plan.md` §5 / §6 Stage 0

---

## 1. Why this ADR exists at all

Deleting code is self-documenting; deleting an *idea* is not. `packages/core` was retired
because its 234 lines were superseded, **not** because its thesis was wrong. The thesis was
right, and it is the same thesis behind two still-open design items (generic entity port,
registration API). Without this record, the next pass reads an empty `packages/` directory,
concludes Jenzi never had a port model, and re-invents one.

This ADR exists so that the retirement reads as **adoption**, and so that the next person who
proposes hand-writing a capability port has to argue against a recorded decision rather than
against a gap.

## 2. The idea, preserved verbatim

From the deleted `packages/core/src/ports.ts` header (recoverable at `git show 0175f14:packages/core/src/ports.ts`):

> Capability ports — the narrow, rigid interfaces a provider can implement.
>
> A provider (e.g. SQLite, Supabase, Better Auth) declares WHICH of these it satisfies in its
> provider manifest, and must implement the matching port.
> **This is the "rigid core, flexible edges" rule: ports are stable; providers swap.**

That rule is adopted. What is retired is Jenzi's private implementation of it.

## 3. Context

`packages/{core,db,ai}` plus `apps/daemon` totalled 558 LOC and predated Jenzi's dependency on
Jini. `12-server-reuse-plan.md` §5 measured them against the Jini packages Jenzi already
symlinks and found the replacement ratio not close (144 → 24,684 for the db layer alone).
Stage 1 landed `apps/server`, which boots a real daemon via `createLocalNodeDaemon` and
supersedes `apps/daemon` outright.

## 4. Decision

**Jenzi holds no first-party capability-port abstraction. The port vocabulary is
`@jini-ai/server`'s, and Jenzi consumes it.**

Concretely, the mapping from the retired idea to its adopted implementation — each right-hand
claim verified against Jini source, not against the plan document:

| Retired concept (`@chassis/core`) | Adopted implementation | Evidence |
|---|---|---|
| `Capability = "db" \| "auth" \| "storage" \| "realtime"` (4 members) | `CapabilityId` — 14 members (`run:transport`, `run:inject`, `agent:discovery`, `tool:delegated`, `tool:catalog`, `host:read`, `host:exec`, `db:admin`, `net:egress`, `daemon:control`, `memory:store`, `routines:schedule`, `media:generate`, `ui:session`) | `Jini/packages/server/src/feature.ts:76-91` |
| *(no equivalent — every capability was equally available)* | `CORE_CAPABILITIES` — the 3 a feature may default to *on* under `core-only`, with the explicit rule that a feature mixing a core and a non-core capability does **not** qualify on the strength of its safe half | `feature.ts:103-115` |
| Provider manifest declaring which ports it satisfies | `defineJiniFeature` + `resolveFeatureActivation` | `feature.ts:166`, `feature-activation.ts` |
| `ProviderRegistry` / `ToolRegistry` | `@jini-ai/core`'s `createToolRegistry`, `Pack`, `Bindings` | per `12-server-reuse-plan.md` §5 (not independently re-verified here) |

The upgrade is not only the member count. `@chassis/core`'s `ToolRegistry.get()` returned the
live handler to any holder of the registry reference, and `apps/daemon/src/index.ts:22` used
exactly that (`tools.get("db.ensureResourceTable")!`) with no gate — while `packages/ai/src/
meta-tools.ts:35-36` carried a `// NOTE: permission enforcement belongs in the gateway
filter-chain (TODO)`. Adopting Jini's vocabulary also adopts the authorization boundary that
TODO was standing in for.

## 5. Consequences

**Accepted:**
- Jenzi's port vocabulary is now versioned outside Jenzi. A capability Jenzi needs and Jini lacks
  is a Jini change, not a local one. That is the intended cost of convergence.
- Private `@jenzi/<feature>` packages own Jenzi product policy and presentation. App composition
  binds published entries, callbacks and slots. Routes, caller policy, lifecycle, window context and
  transports remain with the app. Add runtime-specific entries only when a consumer needs them.
- `packages/*` is reserved for genuinely shared pure Jenzi contracts that cannot be injected or
  reused from Jini. Contracts cannot import apps, features, React or Node code.

**Rejected alternative:** keeping a thin `@chassis/core` re-export shim during transition
(floated in `05-integration-architecture.md` §1). Nothing imported `@chassis/*` outside the
deleted trees, so the shim would have had zero consumers on the day it was written.

**Not decided here:** the generic entity port and registration API (open-queue items 1 and 2)
are where this thesis next gets applied. This ADR fixes the vocabulary they build on; it does
not design them.

## 6. Enforcement

1. No `@chassis/*` or `@app-chassis/*` import specifier in any source file. (`apps/admin` and
   `apps/studio` still carry `@app-chassis/*` *package names* in their own `package.json`;
   those are names, not specifiers, and are owned elsewhere.)
2. A new hand-written capability union, port interface, or provider registry inside Jenzi is an
   ADR violation. Extend `CapabilityId` in Jini instead, or record a superseding ADR here
   explaining why the capability cannot live in the shared vocabulary.
3. Features cannot import other features or apps, including types, re-exports, lazy imports and tests.
   App composition alone binds feature public entries. Keep Node and browser entries isolated and
   production imports out of testing entries.
4. `pnpm jenzi:boundaries` prints a report without writing files. PR CI checks against the reviewed
   exact allowance multiset. New findings, stale counts and allowance growth against the target
   branch all fail. When an edge is removed, refresh the reviewed allowance file explicitly with
   `pnpm --silent jenzi:boundaries --snapshot` and review the diff. Use `--strict` for the final zero-debt gate.

## 7. Directory structure

Vitest discovers `__tests__/` files beside `src/` in features, apps and packages. Shell behavior
E2E stays under `apps/shell/e2e/`. Tests inside a feature are still subject to feature boundaries.

## 8. Related

- `ADS-memory/.local-artifacts/zana-gap-analysis-2026-09-04/12-server-reuse-plan.md` §5, §6 Stage 0 — the measurement and the plan
- `.../05-integration-architecture.md` §1 — the prior, independent verdict on the same question
- `Jini/packages/server/src/feature.ts` — the adopted vocabulary
- `apps/server/src/main.ts` — the replacement for `apps/daemon`
