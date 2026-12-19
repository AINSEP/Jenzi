# Jenzi Jini swaps — 2026-12-18

Branch `jenzi/real-ai-evals-1211`. Inputs were the [job](../codex-jobs/jini-swaps-1218.md), [12-18 capabilities check](jini-capabilities-check-1218.md), [12-17 inventory](hand-rolled-vs-jini-1217.md), and Jini's installed export maps, declarations and implementations. The Jini checkout served as a read-only reference.

## Swap results

| Item | Result | Evidence or gap |
| --- | --- | --- |
| 1. Desktop shutdown | Done `c173d9caf14cee47a82b70f0e50c61b50e3e2ff2` | `routeQuitSignals`, `decideBeforeQuit` and `createShutdownTracker` from `@jini-ai/desktop-host/shutdown` 0.7.20. The inner Electron app handles `SIGINT`, `SIGTERM` and `SIGHUP` after readiness and drains pending preview and shell teardown before quitting. |
| 2. CDP probe | Stopped | `@jini-ai/platform/net` 0.7.12 `probeLoopbackHttp({ url }, { timeoutMs? })` makes one request, discards its body and returns `Promise<boolean>`. Jenzi needs the `/json/list` body on each attempt until it contains the exact Electron target ID. A 200 alone can belong to another listener. |
| 3. Binary body readers | Stopped | `@jini-ai/core/contracts/server` 0.7.27 `readBodyBytes({ request: Request }, { maxBytes? })` cancels the Web stream when a chunked body exceeds its limit. With Node's `Readable.toWeb` adapter that cancellation destroys the request and the socket needed to return Jenzi's Design or Speech refusal. The 0.7.28 tarball has the same behavior. `http-kit/node-bridge` 0.7.20 has a socket-preserving `readBoundedBody` for `IncomingMessage`, while its Node-to-Web request conversion is internal. Jenzi's Design asset, capture and preview-shot handlers also accept local readable bodies. The generic `api.ts` JSON reader belongs to the excluded router item. |
| 4. Store-publishing approval | Stopped | `@jini-ai/core/gated-mutations` 0.7.27 `confirm(...)` starts a new token TTL at confirmation and `execute(...)` requires fresh authorization and a resolved actor identity. Jenzi starts a private claim's 90-second window when the card is shown and consumes the first attempt even for a denial, stale plan or expired approval. The standalone `redeemToken({ store, token, now })` and `InMemoryTokenStore.tryRedeem({ token, now })` accept the exact expiry instant and leave failed expired claims unredeemed. The 0.7.28 tarball keeps the same expiry and redemption semantics. |
| 5. Path containment | Done `18361bcbd94a943aed2ce737e074857ad3348ac0` | Six sites use `@jini-ai/core/primitives` 0.7.27 `pathContains`. Existing physical-path resolution, strict descendant checks, and the trace file's same-volume restriction stay at their respective call sites. |
| 6. Chat-history migration | Done `d56fabf423fcc2ff03d423bfff4b6860c954660d` | `@jini-ai/db/migrate` 0.7.12 `runMigrations` owns the SQLite transaction and `jenzi_chat_history_migrations` ledger. An unrecorded database with `user_version` below 1 receives the existing additive column and schema changes and is marked 1 in the same transaction as ledger step `0001_chat_history`. At `user_version >= 1`, the step records the existing migration without rerunning its schema changes or lowering the pragma. Chat history now opens asynchronously during shell startup so run operations can remain synchronous after initialization. The migration E2E file covers legacy row preservation, ledger adoption and reopen. |
| 7. Android command wrappers | Stopped; comment fixed in `4bdb5cdf05f3ac664f721544f1af11cd0ae687a4` | `@jini-ai/platform/shell` 0.7.12 `execFileBuffered(command, args, opts?)` returns `stdout: string` and runs `String(stdout).trim()` even with `encoding: 'buffer'`. Both Android paths need byte-for-byte PNG stdout in a `Buffer`. The stale USB comment was corrected independently. |
| 8. Local port policy and CDP port selection | Done `e8045d6e49e116fd1e52f1a21a318b20beb1a4f9` | Added a direct shell dependency on the existing lockfile version `@jini-ai/devops` 0.7.12. `createPreviewPortPicker` now uses ordered `ports` and `exactPort` with real bind starters and teardown callbacks. Chromium still needs the probe before Electron readiness. The existing child probe now uses the shared picker, and the selected Chromium port is reserved in the application's picker. Metro retains its lease through the handoff from the temporary listener to Expo. |
| 9a. Turn receipts and undo | Stopped | `@jini-ai/vibecoding/core` 0.7.12 `undoTurnChangeReceipt({ receipt, port }, { signal? })` always treats `unverified` entries as conflicts and its `TurnChangeUndoPort.apply` commits the entire inverse batch, including `after: null` deletions. Jenzi allows owner-confirmed unverified changes and reports `needsDelete` through a separately authorized flow. The two paths need those behaviors represented without clearing receipt evidence or misreporting an incomplete inverse as applied. |
| 9b. App Trash registry | Stopped | `@jini-ai/platform/fs` 0.7.12 `createDirectoryRegistry({ file, canonicalPath })` stores fixed `{ id, name, path, createdBy, lastOpened }` records. Jenzi discovers existing colocated `.jenzi-trash.json` markers and needs their original entity ID, actor, trash timestamp and platform. `moveDirectoryVerified({ from, to, commit })` takes a synchronous commit and has no existing adapter for Jenzi's asynchronous removal gate and colocated metadata. Replacing the current format would require a new registry and compatibility migration. |

The registry lists 0.7.12 as the latest published release of `platform`, `vibecoding` and `devops`. No existing Jini dependency version changed.

## Excluded by the job

- `local-access.ts` — skipped pending Jini PR #159.
- `expo-phone-lan.ts` raw spawn — skipped pending Jini PR #158. The port swap uses its existing teardown as the picker stop callback.
- `credentials.ts` `secrets_vault` rebuild — skipped for Jini ownership.
- `workspace-approvals.ts` — skipped pending per-window broadcast.
- `preview-errors.mjs` — skipped pending a page-serializable redactor.
- Capabilities section 1 rows 7 and 10 — skipped. The router and chat-run lifecycle replacements were outside this job.
- Capabilities section 2 — skipped. These extractions belong in Jini.

## Verification and delivery

| Package | Scoped `oxlint` | Local `tsrs` |
| --- | --- | --- |
| `@jenzi/shell` | Passed | Skipped per owner instruction |
| `@jenzi/app-backend` | Passed | Skipped per owner instruction |
| `@jenzi/chat` | Passed | Skipped per owner instruction |
| `@jenzi/design` | Passed | Skipped per owner instruction |
| `@jenzi/plugins` | Passed | Skipped per owner instruction |
| `@jenzi/preview` | Passed with three existing `no-control-regex` warnings in the Expo and linked-preview sources | Skipped per owner instruction |
| `@jenzi/trash` | Passed | Skipped per owner instruction |

`git diff --check` passed, and the shell's DevOps dependency resolves to an existing lockfile snapshot. Tests, builds and all type checks are for GitHub Actions. The working copy contained edits from other sessions, so delivery uses a fetched remote ancestry check before the fast-forward push instead of an autostash/rebase.

The last code commit in the push is `e8045d6e49e116fd1e52f1a21a318b20beb1a4f9`. The pushed branch tip is the commit that adds this report. Git assigns its SHA after this file is written. Resolve it with `git log -1 --format=%H origin/jenzi/real-ai-evals-1211 -- ADS-memory/reports/jini-swaps-1218-report.md`.
