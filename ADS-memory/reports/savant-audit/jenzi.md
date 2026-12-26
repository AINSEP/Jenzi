# Jenzi Savant audit

Reviewed main `bae6818f55dcea6fd9beecb20786b29e987e78e5`. All locations refer to that tree. Both changes merit targeted fixes. The hook extraction preserved several existing behaviors, so a finding in moved code does not imply the move introduced it.

## PR #4 — fix

The supplied `2df854546f3df54e71eeed05c310a276c1a5fbee` has one parent. Its first-parent diff changes only the Play fixture. The current assertions at `apps/shell/e2e/store-plugins.test.mjs:182` check the specific request, response and next step. I traced the named work through `cf508466..eba7a9ce`, including `09b31b06`, `0699144b`, `f3e1b697` and `66497708`, and followed subsequent edits on main. The phone changes in this series concern the preview panel and QR wait.

### Security

| Location | Severity | Class |
|---|---|---|
| `evals/run.mjs:35`, `evals/lib/opencode-plan.js:11`, `evals/lib/chat-check.selftest.mjs:362` | High | Insufficient input authorization |
| `features/chat/src/server/engine-admission.ts:27` | Medium | Insufficient profile isolation |
| `evals/lib/subq-lock.mjs:56`, `evals/lib/subq-lock.mjs:76`, `evals/lib/run-suite.mjs:221` | High | Lease validation and time-of-check race |
| `evals/lib/chat-check.mjs:30`, `evals/lib/run-suite.mjs:229`, `evals/run.mjs:103` | High | Unsafe resource lifetime |
| `evals/lib/opencode-receipt.mjs:171`, `evals/lib/run-suite.mjs:86`, `evals/lib/report.mjs:23` | Medium | Sensitive diagnostic disclosure |
| `apps/shell/e2e/phone-preview.mjs:26`, `apps/shell/e2e/phone-preview.mjs:33`, `evals/lib/checks.mjs:82` | Medium | Sensitive diagnostic disclosure |

### Correctness and maintenance

**High · Cleanup can delete a live profile.** `evals/lib/run-suite.mjs:118` and `:119`, `evals/lib/chat-check.mjs:12`. A bounded close races a timer. Losing the race leaves the close running. If the shell still drains writes after 20 seconds, the next step removes its working directory. Record the failure, retain the directory while close is unresolved and remove it once after confirmed shutdown. Keep independent browser errors.

**Medium · Ambiguous receipts can pass.** `evals/lib/opencode-receipt.mjs:297` and `evals/lib/run-suite.mjs:70`. Zero and multiple distinct session IDs both return undefined. Two conflicting events plus one stored binding therefore select that binding. A single event also wins over a conflicting binding. Distinguish absent from ambiguous, require agreement when both sources exist and return a specific receipt code on conflict.

**Medium · A retained alert can end a restart immediately.** `evals/lib/checks.mjs:91`, `:151–158`. The previous alert is normalized for display while the wait reads raw DOM text. Repeated whitespace in an unchanged old alert makes it compare unequal. The wait ends before the next revision and the assertion fails. Compare equivalent snapshots, keeping display formatting separate. Track disappearance so a repeated failure after clearing counts as new.

**Medium · Process-wide configuration mutation.** `features/chat/src/server/agent.ts:152–156`. Creating a runtime deletes configuration from the parent process permanently. Two runtimes in one process observe different configurations even when neither has launched a turn. Pass isolated environments through discovery and launch, and preserve the original parent environment.

**Medium · Excessive branching.** Current counts below use one entry plus decisions, loops, catches, logical operations, conditional expressions, default arguments, optional links and logical assignments, excluding nested functions. Counts cover touched logic, including inherited branches. A change to one outcome requires reasoning about unrelated cases in the same function. For example a new completion state can pass row validation but fail terminal ordering. Extract named validators and separate orchestration phases. Enforce a maximum of 10 per changed function and preserve behavior with boundary tests.

| Current location | Function and complexity |
|---|---|
| `features/chat/src/server/engine-admission.ts:22` | opencodeProfileAdmitted 24 |
| `features/chat/src/server/agent.ts:473`, `:527` | attempt 16, run 43 |
| `apps/shell/server/api.ts:632` | replyExecution 11 |
| `apps/shell/server/start.mjs:50` | startShell 22 |
| `evals/lib/opencode-receipt.mjs:130`, `:231`, `:289` | verifyReceiptRows 56, findReceiptDatabase 13, sessionIdFromEvents 14 |
| `evals/lib/chat-check.mjs:127`, `:148` | selectionPersisted 12, pick 16 |
| `evals/lib/run-suite.mjs:40`, `:124`, `:135`, `:238` | exercise 27, runCase 12, finish 11, run 21 |
| `evals/run.mjs:11` | main 47 |

## PR #8 — fix

Reviewed the first-parent diff of `cfdbdc1e971817cd6593c46b8a7206079fc8d64d` and its 30 paths on main. Keep the feature hooks and repair the following behavior.

### Security

| Location | Severity | Class |
|---|---|---|
| `apps/shell/src/composition/slices/settings.hooks.ts:19`, `:35`, `apps/shell/src/composition/slices/settings.tsx:22` | Medium | Stale security state |

### Correctness and tests

**Medium · Raw transport errors reach settings and publishing.** `apps/shell/src/shared/api.ts:20–25`, `apps/shell/src/composition/slices/settings.hooks.ts:40` and `:75`, `features/shipping/src/react/hooks.ts:100`. Offline fetch can reject with a TypeError before an API error exists. The hooks show its message verbatim and discard structured codes and incident references on API errors. Map network and malformed-response failures to safe action-specific text and a stable code. Preserve validated incident references once.

**Medium · Successful retry leaves the failure visible.** `apps/shell/src/composition/slices/settings.hooks.ts:58–65` and `apps/shell/src/composition/slices/settings.tsx:47`. Fail the first permissions read and restore connectivity before focus. The switch loads alongside the stale sign-in warning. Clear the read error on success and keep write failures separate so a background read cannot erase them.

**Medium · Backend controls report an obsolete state.** `features/app-backend/src/react/hooks.ts:154–157`, `:167` and `features/app-backend/src/react/index.tsx:79–85`. Stop succeeds but the next status read fails. The ready badge, Admin link and Stop action remain available. Invalidate stale controls after a mutation, separate link failure from status failure, provide a retry and show a coded error for the failed operation.

**Medium · Preview stop errors outlive the dialog.** `features/observability/src/react/hooks.ts:107–115` and `features/observability/src/react/memory-chip.tsx:71`, `:97`. Fail a stop, close the dialog and reopen after that preview disappears. The same anonymous alert persists, with no code or target. Scope errors to the preview and dialog instance, clear on dismissal and ignore late notices from earlier opens.

**Medium · The architecture test misses violations.** `apps/shell/__tests__/react-hooks-in-views.test.ts:28` and `:34`. Feature enumeration skips nested views. The scanner has complexity 14 and checks spelling without resolving imports. A nested view or an aliased state hook passes. Reuse recursive enumeration and inspect React imports and call expressions with the TypeScript parser. Keep intentional exceptions explicit. The test makes a real assertion. Its green result covers only the matched sources.

### Verification and reuse

The view guard passed under Node. This was a source audit with focused in-memory checks. No live provider, browser suite or full build ran. The preview cancellation test exercises the actual preview controller and the SQLite tests execute real queries. No unit-under-test mock was established in those tests.

No installed `node_modules/@jini-ai/*` or sibling Jini checkout was present. I checked AINSEP/Jini’s published capability catalog and inspected the pinned core and platform package declarations. The platform already supplies process control. Jenzi’s join classification adds product-specific evidence requirements. The capability review is limited to the available catalog and package surfaces.

## Sol fix jobs

Each branch has a hard ceiling of 600 changed lines including tests, counting additions and deletions together. Run each failing check on main first and require it to pass after the change. Security rows follow table order. Their full scopes and tests are private.

| Branch | Scope | Acceptance |
|---|---|---|
| `fix/savant-admission-1219` | #4 security rows 1–2 | Private checks 1–2 |
| `fix/savant-lease-1219` | #4 security row 3 | Private check 3 |
| `fix/savant-lifetime-1219` | #4 security row 4 | Private check 4 |
| `fix/savant-evidence-1219` | #4 security rows 5–6 | Private checks 5–6 |
| `fix/savant-access-1219` | #8 security row 1 | Private check 7 |
| `fix/savant-drain-1219` | `evals/lib/{run-suite,chat-check,chat-check.selftest}.mjs` | Delay close beyond the deadline. Assert zero removals while pending, one after confirmed close and both independent errors recorded. |
| `fix/savant-receipts-1219` | `evals/lib/{opencode-receipt,run-suite,chat-check.selftest}.mjs` | Conflicting events or binding disagreement fail with a code. A sole binding passes. All three receipt functions score at most 10. |
| `fix/savant-phone-wait-1219` | `evals/lib/{checks,chat-check.selftest}.mjs` | Retain a multiline alert through restart and render the requested revision later. Wait succeeds. Clear then repeat the alert and require prompt failure. |
| `fix/savant-runtime-1219` | `features/chat/src/server/{agent,engine-inventory}.ts`, runtime tests | Construct twice with configured parent env. Both see the original values and the parent is unchanged. Exercise cancellation and success. Reduce attempt and run to 10 or less. |
| `fix/savant-shell-1219` | `apps/shell/server/{api.ts,start.mjs}`, shell tests | Complexity gate fails at 11 and 22, then passes at 10 or less. Verify both execution modes and failed startup cleanup. |
| `fix/savant-picker-1219` | `evals/lib/{chat-check,chat-check.selftest}.mjs` | Both picker functions meet 10. Cover missing saved model, mismatched effort and delayed save. |
| `fix/savant-suite-1219` | `evals/lib/{run-suite,chat-check.selftest}.mjs` | Gate the four listed functions at 10. Check reporting once on overlapping shutdown and normal completion. |
| `fix/savant-cli-1219` | `evals/run.mjs`, `development/ci/suite-plan.test.mjs` | Gate main at 10. Compare dry-run plans and reject duplicate engines before launch. |
| `fix/savant-notices-1219` | `apps/shell/src/composition/slices/settings.hooks.ts`, `features/shipping/src/react/hooks.ts`, hook tests | Reject each save with a fetch TypeError and a coded API error. Require safe text, code and any incident once. Recover a failed focus read without hiding a write failure. |
| `fix/savant-backend-1219` | `features/app-backend/src/react/{hooks.ts,index.tsx}`, UI tests | Stop then fail refresh. Hide stale link and Stop, show code and recover on retry. A failed link lookup preserves known status. |
| `fix/savant-memory-1219` | `features/observability/src/react/{hooks.ts,memory-chip.tsx}`, UI tests | Reject stop before and after dismissal. Only the active dialog shows a targeted coded error. Reopening is clean. |
| `fix/savant-view-guard-1219` | `apps/shell/__tests__/react-hooks-in-views.test.ts` | Assert detection of nested and aliased hook fixtures. Detect both, ignore strings and comments, and keep every helper at 10 or less. |
