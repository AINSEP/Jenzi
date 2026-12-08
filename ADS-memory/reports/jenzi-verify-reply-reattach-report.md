# Independent reply reattachment verification

Tested `jenzi/visible-shell` at `134e73e` against the reply-reattach plan and commits `ecd20bf`, `012ef6c`, `a10ad41`, and `a9edc7c`.
- **High — SQLite upgrade fails for profiles without `run_id`.** Seed an old `chat-history.sqlite` with one saved message and no `run_id`, then read that chat. `features/chat/src/server/chat-history.ts:17,163` returned “Chat store unavailable” caused by “no such column: m.run_id”. The saved row remained on disk.
- **Medium — app/thread scope is not enforced for run-ID lookups.** Source review of `apps/shell/server/api.ts:639-645` and `features/chat/src/server/chat-history.ts:100-106` shows follow, Stop and run-ID status validate owner but not app/thread. The store fixture rejected a different owner. The HTTP host supplies one fixed operator (`apps/shell/server/composition/slices/chat.ts:17`).
- **Low — cross-page test undercounts Fix it.** In the Dashboard → Design → Workspace → Ship journey, the repair returned on the legacy stream but the counter only tracked durable starts. `apps/shell/e2e/cross-page-evals.test.mjs:92,164` reported “Fix it launches once”, 4 vs 5. Later Ship assertions were not reached.
- **Duplicate start passed.** Two concurrent identical starts in one shell returned the same receipt and produced one fixture tool call.
- **Restart passed.** Seeded stale queued/running receipts became failed with an explicit restart reason and exactly one terminal frame across two reopens. Partial output survived and the same reply IDs could not relaunch.
- **Reconnect passed.** The original follower received a window event and an inert confirmation token once. Reconnect received only durable frames. The browser reload test also kept partial output and an unsent draft.
- **Legacy Stop passed.** The dock Stop button terminated a held Preview Repair engine before the pending source write.
- **Gates passed.** Shell `tsc --noEmit` and boundaries (9 reviewed findings, no allowances changed).
- **Serial E2E.** Startup timing 11 passed + 1 TODO, dock parity 20/20, Preview Repair 10/10, AI Providers 8/8, cross-page 3 passed + 1 TODO + the fixture failure above.
- **Engineering guidance.** 7 passed, including both chat cases. 5 failures trace to the missing pinned `jini-se-plugin` payload (Jini remote lacks `6d91ed04`). 3 signed-in tests skipped.
