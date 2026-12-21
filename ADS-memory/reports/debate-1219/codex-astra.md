## Q1 — A. Extend the existing Jini byte-backed workspace

The decisive finding is that Jenzi **already uses `openFileTreeProject`**. The migration is primarily about removing text-only assumptions downstream.

- `apps/shell/server/projects.ts:191–195,242` opens Jini’s bounded, revisioned project and subsequently decodes bytes as text. Preserve the store and separate text editing from binary asset access.
- `apps/shell/src/shared/contracts.ts:25,40,59–65` defines string files, text asset extensions and string diffs. Keep editor-facing text contracts and expose revision-bound asset descriptors containing path, size and hash. Give agents a dedicated asset-import operation.
- `features/preview/src/server/expo-phone.ts:250–278` already coordinates revision checks, staging, refresh and rollback. Include assets in that same revision and rollback boundary. Export must consume the identical snapshot.

Reuse Jini’s bounded byte reader for ingestion. Keep asset policy and orchestration in shared server logic. Fix any missing binary snapshot primitives upstream in Jini.

**Biggest risk:** Jini’s snapshot interface still assumes decoded content (`projects.ts:472–481`). Widening path admission prematurely could break ordinary saves, undo and recovery.

**What would change my mind:** If Jini cannot supply atomic mixed-content revisions within acceptable storage and performance limits, choose B with a manifest committed in the source revision and immutable, hash-addressed bytes.

## Q2 — C. Split by layer, starting now

I would extract the catalog first, then confirmation and policy, handlers, and finally registration wiring. Coordinate individual extractions with overlapping Jini swaps.

- `apps/shell/server/project-tools.ts:90–246,786–792,1215–1218` shows capability definitions, availability and effects serving both execution and registration. A shared catalog is a natural independent module.
- `project-tools.ts:1089–1136,1246–1250` distributes confirmation and authorization decisions across two functions. Extract shared policy while preserving checks at their existing enforcement points.
- The historical Jenzi backlog (current in JPL) and `ADS-memory/reports/jini-gap-specs-1219.md:81` undermine the case for waiting globally. Even the undo migration explicitly retains Jenzi’s confirmation offers and separate deletion authorization. Most listed swaps target other modules.

Keep `createProjectTools` as the composition root. Extract from the current branch in small, behavior-preserving moves without resurrecting PR #10 or introducing another security framework.

**Biggest risk:** Separating policy from execution can accidentally change approval ordering, workspace scoping or one-use undo semantics.

**What would change my mind:** Choose B if the published Jini APIs demonstrably replace substantial portions of the catalog, confirmation or registration interfaces themselves. Otherwise, waiting leaves the main structural problem untouched.

The decisive finding is that Jenzi **already uses `openFileTreeProject`**. The migration is primarily about removing text-only assumptions downstream.

- `apps/shell/server/projects.ts:191–195,242` opens Jini’s bounded, revisioned project and subsequently decodes bytes as text. Preserve the store and separate text editing from binary asset access.
- `apps/shell/src/shared/contracts.ts:25,40,59–65` defines string files, text asset extensions and string diffs. Keep editor-facing text contracts and expose revision-bound asset descriptors containing path, size and hash. Give agents a dedicated asset-import operation.
- `features/preview/src/server/expo-phone.ts:250–278` already coordinates revision checks, staging, refresh and rollback. Include assets in that same revision and rollback boundary. Export must consume the identical snapshot.

Reuse Jini’s bounded byte reader for ingestion. Keep asset policy and orchestration in shared server logic. Fix any missing binary snapshot primitives upstream in Jini.

**Biggest risk:** Jini’s snapshot interface still assumes decoded content (`projects.ts:472–481`). Widening path admission prematurely could break ordinary saves, undo and recovery.

**What would change my mind:** If Jini cannot supply atomic mixed-content revisions within acceptable storage and performance limits, choose B with a manifest committed in the source revision and immutable, hash-addressed bytes.

