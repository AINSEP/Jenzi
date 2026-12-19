# Jenzi overnight job B

Branch `jenzi/cloud-b-1218`, based on `8818b59` from `jenzi/real-ai-evals-1211`. Verified the exports and implementations in the installed packages from Jenzi’s frozen lockfile.

## Item 1 · Shell API router (capabilities row 7)

**Stopped.** `@jini-ai/core/contracts/server` 0.7.28 exports `readJsonBody`. Jenzi’s `apps/shell/server/api.ts` needs a 512,000-byte JSON reader that rejects malformed UTF-8, a leading BOM and empty input, and can still send its existing 400 JSON response when a chunked body crosses the limit. Jini decodes with a non-fatal UTF-8 decoder, strips a BOM, treats empty input as an empty object and cancels the Web stream on overflow. The unbounded Node bridge builds that stream over the incoming request. Its bounded mode preserves the socket but writes its own 413 response before calling the route handler.

`@jini-ai/http-kit/node-bridge` 0.7.20 exports `createNodeDispatcher`. Its handler receives a Web request and returns a Web response. The shell needs matching on the raw request target, including the exact `/api/tools/call` target and the query marker on `/api/preview/changes?`. It also uses route groups that take the original Node request and write directly to the original response for streaming, binary bodies and downloads. The bridge dispatches by method and URL pathname and owns response writing. Preserving these contracts requires support for raw-target matching and native handlers, plus a configurable JSON reader or a bridge body-refusal hook. The existing router and JSON reader remain in place.

## Item 2 · Chat runs and history (capabilities row 10)

**Stopped.** `@jini-ai/daemon` 0.7.28 exports `createRunLifecycle` at the package root, `createSqliteEventLog` from `@jini-ai/daemon/store/event-log/sqlite`, and `createLiveRunTracker` and `createConversationStartLock` from `@jini-ai/daemon/session-coordination`. The coordination exports manage in-process occupancy. The lifecycle rehydrates from Jini protocol events; its SQLite adapter uses `jini_event_log_runs` and `jini_event_log_entries`. It has no import or replay API for Jenzi’s existing `jenzi_chat_runs` and `jenzi_chat_run_frames` records, and no hook to join the run start or checkpoint to Jenzi’s history transaction.

Jenzi’s transaction in `features/chat/src/server/chat-history.ts` claims the scoped reply ID and creates the assistant message together. Each checkpoint also updates the run sequence, replay frame and, for a status transition, the assistant history in one transaction. Jenzi needs a supported path to adopt existing run IDs, scoped reply IDs, fingerprints and replay cursors, with atomic message projection on new starts and checkpoints. Using both stores independently would allow a crash to leave a run without its corresponding history state. The existing run and history code remain in place.

### Bug #35 · Sending with no run

The reported symptom occurs before `history.runs.claim` in `apps/shell/server/api.ts`. On the client, `bindStartRun` waits for thread creation and `persistUserTurn` before issuing the start request. Commit `67f57e7` already added a six-second gate around these saves and tab-local pending-save recovery for plain text. Once the request reaches `startDurableReply`, it can still be waiting on `projects.readApp` or `replyExecution` (execution settings and, in BYOK mode, credentials) before any row exists. The browser bounds the start request and its subsequent status lookup. The original incident has no trace identifying which pre-claim await stalled. No swap or bug fix landed here, so no failing-first test was added.

## Verification

- `@jenzi/shell` tsrs passed with `-p tsconfig.json --noEmit`.
- `@jenzi/shell` oxlint passed for `server/api.ts` and `server/chat-runs.ts`.
- Local verification was limited to those checks. CI owns test execution.
