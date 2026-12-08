# Reply reattachment plan

**Kept red:** “The reply stream cannot reattach after client timeout.” The [inbox draft](../bug-inbox-drafts.md#jenzi-the-reply-stream-cannot-reattach-after-client-timeout-2026-12-08) records prompt SSE headers but no durable run ID while `apps.list({})` is held. Tovu gotchas were unavailable.

## Contract

- **Start:** `agent.reply.start` validates and claims an ordinary dock turn, atomically saves a queued receipt and assistant stub, and returns `202 { runId, status }` without waiting for provider output. Only the winning claim schedules execution. The runner owns its watchdog, explicit Stop and shutdown signals; a disconnected HTTP client cannot abort it.
- **Idempotency:** Reuse the client-generated `replyId` (assistant message ID) for one attempt, scoped by operator, app/global chat and thread. Enforce a unique key in SQLite. An identical duplicate returns the original receipt, even while running or after completion; changed input under the same key conflicts. Only an explicit new attempt gets a new `replyId`.
- **Persistence:** In `chat-history.sqlite`, save `runId` on the assistant row (`ai_chat_messages.run_id`) and in a Jenzi-owned receipt keyed by the scoped `replyId`, with an input fingerprint. Commit before dispatch, then checkpoint sequenced events and terminal status server-side. Stale runs after a shell restart become interrupted/failed, never automatically relaunched.
- **Follow:** `agent.reply.follow` opens owner-scoped SSE by `runId` and last seen sequence, replaying missed checkpoints before tailing live events. Duplicate frames are ignored. If the start receipt timed out, use read-only `agent.reply.status` by scoped `replyId` until the receipt is found or show “Start not confirmed”; never resend the prompt to reattach.
- **Restore:** Render saved partial output and `Queued`/`Running` (or `Reconnecting…` while detached), then attach from the saved checkpoint. Apply the authoritative terminal result, even if it landed offline. Show `Canceled` only after confirmed cancellation. Keep the unsent draft intact.
- **Scope:** Preserve existing Preview Repair admission and the legacy `agent.reply` path for other callers. Route dock Stop to the run owner. Do not replay window effects or confirmation tokens as fresh actions on reconnect.

## Reuse and estimated changes

- **No Jini change first.** [Jini/CAPABILITIES.md](https://github.com/AINSEP/Jini/blob/7e278ef3fcbcacc50f0dbf3acc2f97274c14ceb1/CAPABILITIES.md#chat--jini-aichat) lists `ChatTransport`, `useRunStream` and the owner-scoped SQLite store. The [transport contract](https://github.com/AINSEP/Jini/blob/7e278ef3fcbcacc50f0dbf3acc2f97274c14ceb1/packages/chat/src/core/transport.ts#L122-L142) already separates `startRun → { runId }`, `reattachRun(runId)` and `fetchRunStatus(runId)`. Jenzi supplies the endpoints, receipt and durable follow adapter; verify those exports against its pinned package when implementing.
- `apps/shell/server/api.ts` (~130 lines) and new `apps/shell/server/chat-runs.ts` (~120) for start/status/follow/stop and runner ownership, with existing permission and window checks.
- `features/chat/src/server/chat-history.ts` (~110) for scoped receipt migration, checkpoint writes, authoritative history reads and restart reconciliation.
- `features/chat/src/react/hooks.ts` (~95) for the transport binding, cursor and restore behavior. `apps/shell/e2e/startup-timing.test.mjs` (~100) for the held-tool cases below.

## Named red cases

- **Starting chat returns a run ID that can reattach without a second submission** (existing TODO) — hold `apps.list`, assert the ID arrives before release, abort follow, reattach, and assert one tool call and one terminal result.
- **Lost start receipt resolves by reply ID** — drop the start response, recover by read-only lookup, and assert a duplicate start with the same key cannot launch again.
- **Reloaded in-flight reply reconnects without canceling** — keep partial output and draft, replay only missing events, and restore the terminal result if completion happened offline.
- **Stop cancels the run, disconnect only detaches** — abort a follower, check the run is still active, then issue Stop and verify the saved canceled result after reload.
