# ADR-0001 — Rigid core, flexible edges: adopted from `@chassis/core`, implemented in Jini

- **Status:** Accepted
- **Date:** 2026-09-05
- **Scope glob:** `apps/**`, `packages/**`, `pnpm-workspace.yaml`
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
- `packages/` is empty. `pnpm-workspace.yaml` keeps the `packages/*` glob with a comment naming
  the constraint: adding `packages/<x>` asserts that `<x>` must **not** be a Jini package.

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
3. `pnpm-workspace.yaml`'s comment is the enforcement point for rule 2 at the package level.

## 7. Directory structure

No `__specs__`/`__tests__` decision is introduced: this ADR retires code and adds none. Jenzi's
existing convention (tests in a `tests/` dir sibling to `src/`, never inside it —
`vitest.config.ts`) is unchanged. It currently matches zero files, because the only tests in
the repo were `packages/core/tests/{provider,tools}.test.ts`, deleted here; the root `test`
script carries `--passWithNoTests` so the empty suite reports honestly instead of failing.

## 8. Related

- `ADS-project-knowledge/.local-artifacts/zana-gap-analysis-2026-09-04/12-server-reuse-plan.md` §5, §6 Stage 0 — the measurement and the plan
- `.../05-integration-architecture.md` §1 — the prior, independent verdict on the same question
- `Jini/packages/server/src/feature.ts` — the adopted vocabulary
- `apps/server/src/main.ts` — the replacement for `apps/daemon`
