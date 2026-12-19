# App version history cloud job, December 19

Base: `e1cb349` on `jenzi/real-ai-evals-1211`. The brief describes a regression that already has a test and retention fix on this base. This job records the investigation and verification.

| Item | Result | Evidence |
| --- | --- | --- |
| 1. Locate writer and inspect pruning | Done | `apps/shell/server/projects.ts` opens `@jini-ai/vibecoding/node` against each app's `history` directory with `historyLimit: 10`, then closes it after each operation. `readSource` captures the working tree and writes use `applyTurn`. The installed `dist/node/project.d.ts` declares the limit and `dist/core/project.d.ts` exposes restore. In the installed `dist/node/store.js`, the snapshot writer atomically writes `history/manifests/<revisionId>.json`; the collector retains manifests referenced by the selection or history pins and blobs referenced by those manifests. |
| 2. Write a reproducing test first | Stale | `9692efe` added the repro first in `apps/shell/e2e/project-history.test.mjs`. It saves distinct editor revisions, restarts the shell and restores the previous revision by ID. `8b8b1b3` added exact manifest and blob assertions across separate opens, legacy-pointer coverage, expiration and restore. No separate historical Actions runs were found for those two commits. |
| 3. Find the root cause | Done | See the chain below and the existing `Root:` line in `8b8b1b3`. |
| 4. Fix or record the Jini gap | Stale | `8b8b1b3` already ships the pinned pnpm patch. The installed dependency confirms durable pins are active. The existing regression tests remain enabled. |

## Five Whys

1. Why did a history directory hold only the current manifest? The collector deleted manifests and blobs outside its live revision set.
2. Why did earlier revisions fall out of that set? Unpatched Jini built it from the selected revision and the handle's in-memory undo/redo entries.
3. Why were those entries gone? Jini's `close()` clears the in-memory history before collection.
4. Why did that happen between saves? Jenzi opens the file-tree project per operation and closes it in `finally`. A longer in-memory history limit cannot survive those closes.
5. Why couldn't the store carry the earlier revisions across opens? Its atomic current pointer persisted the selection but no durable prior revision IDs. The existing patch puts bounded distinct prior IDs in that pointer and includes them in the collector's keep set.

The current configuration retains the selected revision plus up to ten distinct prior revisions across opens. The legacy-pointer path accepts pointers without `prior` and starts retaining revisions as new selections are written. It cannot recover manifests or blobs already collected. Stillwave's on-disk profile was unavailable in this environment.

## Jini gaps

`@jini-ai/vibecoding node.openFileTreeProject`: unpatched 0.7.12 collects prior manifests after clearing handle-local history on close; Jenzi needs bounded restore points across opens. The base already carries a pnpm patch for this gap. This job adds no new patch.

## Verification

- Installed the locked shell dependencies using pnpm 9.0.0 with lifecycle scripts disabled and inspected the patched declaration and implementation files in `node_modules`.
- `tsrs -p tsconfig.json --noEmit` passed in `apps/shell`.
- Scoped `oxlint` passed in `apps/shell` for `server/projects.ts`, `server/project-tools.ts`, `server/turn-changes.ts` and `e2e/project-history.test.mjs`.
- Local tests were skipped by request. Jenzi CI owns the test result.
