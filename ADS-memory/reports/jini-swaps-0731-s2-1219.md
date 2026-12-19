# Jenzi S2 · Jini 0.7.31 swaps

| Item | Disposition | Lines added / deleted |
| --- | --- | --- |
| A2 · Renderer fault ingress | Stopped on the renderer and owner-window trace binding described below | 0 / 0 |
| A4 · Native CLI discovery | Stopped on the discovery cache and probe seam described below | 0 / 0 |
| A6 · Store-publishing card claim | Done in `25552c25`. Card construction and the app/store lock stay in Jenzi. Jini owns the private snapshot, expiry and single-use claim. | 40 / 17, including package manifest and lockfile |
| A7 · Native turn evidence and undo | Stopped on the checkpoint and attribution gaps described below | 0 / 0 |
| A8 · App slugs and Trash markers | Done in `e048285c`. Jini owns alias reservation and the marked-directory move, discovery and restore. Jenzi retains app publication, the removal gate, and permanent purge. | 37 / 63 |

## Jini gaps

- **A2 · `@jini-ai/diagnostics@0.7.31/observability`, `createRendererFaultRelay` and `handleRendererFaultV1`.** The declarations require a host `currentTraceparent` and leave trusted-parent matching to `isLiveParent`. Jenzi's renderer has no operation trace context source, and the existing admitted Node route establishes a profile owner without a live owner/window trace binding. Completing the specified correlation requires a renderer operation context and a server binding whose lifetime is scoped to the admitted owner and window. The current incident sink is synchronous and drops failed writes. A receipt must be tied to confirmed durable acceptance. The legacy relay remains in service.
- **A4 · `@jini-ai/agent-runtime@0.7.31`, `detectAgentsStream` with `discoveryPolicy`.** Each policy scan creates fresh runtime detection state and a fresh catalog cache, and `safeProbe` bypasses the supplied `probeAgent` when policy is present. Jenzi's existing real-iterator test asserts reuse on a second equivalent scan, refresh only on force, and no probe for gated OpenCode. Supply a cache scoped to equivalent admission, stage policy and launch context, and a stage-safe effect seam that can exercise those same assertions through the real iterator.
- **A7 · `@jini-ai/vibecoding@0.7.31/core`, `createNativeTurnCapture`.** Checkpoints need a way to advance the baseline for host-committed batches and attribute each batch to its authoring turn. The shipped API turns every changed path without matching native evidence into an unverified receipt entry, including unrelated owner saves. A competing final read records the foreign bytes as the after-state, and multiple corroborated native writes before one checkpoint become unverified. Jenzi needs to preserve recorded intent and mark only colliding tracked paths interleaved, keep verified successive edits when each has matching evidence, and expose live provenance for the deletion-approval decision. `planTurnUndo` supplies the deferred-deletion plan, but the capture and undo swap is held together.

## Verification

- Scoped `oxlint` passed for the changed Store Publishing, Apps and Trash source files, one package at a time. Those packages have no package-local `tsconfig.json`, so scoped `tsrs -p tsconfig.json --noEmit` was unavailable.
- The dispatch limited local checks to tsrs and oxlint, so the separate Jini-first script was skipped. The baseline contained no entries for the swapped files.
- No test changes or local test runs. A static count of direct `test` and `it` declarations in named test/spec files was 865 before and 865 after. This count excludes dynamically registered cases.
- New non-glue files: zero. The sibling Jini checkout was absent. Searched the npm 0.7.31 declarations with `rg -i 'prepareDisplayClaim|NativeDiscoveryPolicy|discoveryPolicy|RendererFault|planTurnUndo|NativeTurnCapture|DirectoryAlias|MarkedDirectory'` and inspected the corresponding installed declarations and implementations.
- A8 uses the store's same-ID retry check within the Jini contract. The existing Jenzi move command creates a new Trash ID for each request and exposes no caller retry ID.
