# Jenzi feature-package restructure — Batch D

Starting point `d082e10`, 55 reviewed boundary findings. Inputs were the [feature-package plan and Coordinator review](plans/feature-packages.md), [Batch C handoff](jenzi-restructure-c-report.md), and [Jini 0.7.10 asks](jenzi-jini-0710-asks.md). Raw gate logs and isolated fixtures are in [restructure-d](../.local-artifacts/restructure-d/).

## Run 20 — Chat React

- Moved the dock, history-facing hooks, folder staging and approval views into `@jenzi/chat/react`. Renderer composition binds the same page/window context, navigation, invalidation, execution settings, Voice and Terminal callbacks. Shipping uses the same approval view through composition.
- Reuse — `features/chat/src/{react/,contract.ts}` and `apps/shell/{composition/chat-contract.ts,src/composition/slices/chat.tsx}`: Tovu exposes the feature via `apps/admin/src/features/ai-assistant/index.ts` and wires execution, transport and dock layout in `apps/admin/src/{App.hooks.ts,components/AssistantDock/hooks/}`. Published Jini 0.7.8 Admin `dist/shell/components/AssistantDock` and Chat `dist/{react,transports}` supply the dock, history controller and SSE transport. Jenzi retains only its window, app and legacy history bindings.
- Boundary ratchet **55 → 35**, verified against the `d082e10` allowances. Offline frozen lockfile verification and shell typecheck passed.
- The two-mode provider case passed before and after. All 15 other Dock cases passed on baseline. After the move, 3 passed (folder staging on its retry), the watchdog case failed twice, and 11 timed out in `page.goto` even on retry. [Baseline](../.local-artifacts/restructure-d/20-before-summary.txt) · [After](../.local-artifacts/restructure-d/20-after-summary.txt)
- The watchdog case passed on [baseline](../.local-artifacts/restructure-d/20-before-dock-03.log). After the move and on its one isolated retry, it reached the reopened Workspace but timed out waiting for `agent.reply` at `dock-parity.test.mjs:168`. The gate is not green. This matches the known flake signature but does not establish that the move caused it. [After](../.local-artifacts/restructure-d/20-after-dock-03.log) · [Retry](../.local-artifacts/restructure-d/20-after-dock-03-retry.log)
- The dock expand/collapse diagnostic intercepted a Google Fonts stylesheet with the existing offline fixture pattern and passed the same case that twice timed out on navigation. This isolates a page-load issue in that case, not the watchdog timeout. No original test or assertion was edited. [Offline diagnostic](../.local-artifacts/restructure-d/20-after-offline-diagnostic.log)

| Known baseline red | Before | After |
| --- | --- | --- |
| Reloaded follow-up | `codex` ≠ `claude`, “A was silently switched to B’s engine.” [Log](../.local-artifacts/restructure-d/20-before-dock-01.log) | Same assertion and ledger selection. [Log](../.local-artifacts/restructure-d/20-after-dock-01.log) |
| Reloaded Workspace picker | `Codex · Installed` fails `/Claude Code/`. [Log](../.local-artifacts/restructure-d/20-before-dock-02.log) | Same assertion and selected row. [Log](../.local-artifacts/restructure-d/20-after-dock-02.log) |

## Run 21 — Chat Node

- Not started. Run 20 did not match its watchdog baseline on the one allowed retry. No boundary delta. The working tree remains at 35 findings.

## Run 22 — Desktop Voice and strict boundaries

- Not started. Strict-zero review is deferred until the preceding runs pass. No boundary delta. The working tree remains at 35 findings.

## Final checks

- Shell `tsc --noEmit` passed. [Log](../.local-artifacts/restructure-d/final-tsc.log)
- `pnpm -s jenzi:boundaries:ci` passed with 35 reviewed findings. [Log](../.local-artifacts/restructure-d/final-boundaries-ci.log)
- `node --test development/scripts/boundaries.test.mjs` passed 4/4. [Log](../.local-artifacts/restructure-d/final-boundaries-test.log)

## Open items

- The execution ledger stays owner-profile scoped. The per-workspace engine behavior is an owner decision for a separate change, not a move fix.
- The Run 20 candidate is uncommitted for Coordinator review. No Workspace edit, watch, undo, source-drain, Jini-bound or existing dock test files changed. No new dependency versions or boundary allowances were added.
- For the next attempt, rebaseline the dock cases with external assets intercepted the same way in both trees. If the watchdog mismatch remains, reproduce the post-reload send failure on the unmoved tree before changing behavior. Runs 21 and 22 can resume only after run 20 meets its gate.

## Questions for Tovu

- None for the run 20 move. The Coordinator supplied the upstream scope decision for this batch.

## Batch D2

- Matched comparisons use a detached `d082e10` worktree, the installed pnpm artifacts with checkout-local workspace links, fresh scratch profiles, a common offline Playwright preload and the same loopback ports on both sides. The scratch preload uses the original isolated-checkout containment technique. The Vite shim accounts for the baseline checkout itself living under the normally denied `ADS-memory` path. The existing dock test is unchanged. [Baseline boot smoke](../.local-artifacts/restructure-d/d2-worktree-smoke.log)

### Run 20 — Chat React

- Round 1 ran all 17 dock cases on each tree. Baseline 13/17 and moved 14/17. The watchdog passed both, and neither had a `page.goto` timeout. The Multi-agent case hit the same detached menu item in both at line 526. Native resume hit the 10-second request wait at line 562 on baseline only. The two engine-scope tests were red in both, including the second test's shared-profile save wait at line 295. [Base round 1](../.local-artifacts/restructure-d/d2-20-dock-1-base.log) · [Moved round 1](../.local-artifacts/restructure-d/d2-20-dock-1-moved.log)
- Round 2 baseline reproduced the original watchdog signature on unmoved `d082e10`: `page.waitForRequest: Timeout 10000ms exceeded while waiting for event "request"` at `dock-parity.test.mjs:168:22`. The checkpoint runs finished first and the failure was on the post-reload Send. This rules out a move-only failure signature. [Base round 2](../.local-artifacts/restructure-d/d2-20-dock-2-base.log)
- Round 2 moved was 14/17 versus baseline 12/17. The watchdog passed on moved, and native resume missed the same request at line 562 on both. Multi-agent passed on moved after the shared round-1 failure. No moved-only failing case or navigation timeout across either round. The runtime picker passed in both execution modes on both trees. [Moved round 2](../.local-artifacts/restructure-d/d2-20-dock-2-moved.log) · [Base picker](../.local-artifacts/restructure-d/d2-20-provider-base.log) · [Moved picker](../.local-artifacts/restructure-d/d2-20-provider-moved.log)
- Isolated checks confirmed both known engine reds. Follow-up reached the same mismatch (`codex` vs `claude`) in full round 1 and both isolated runs read `codex` before the reload Send timeout. The standalone Workspace picker selected `Codex · Installed` rather than matching `/Claude Code/` on both. [Follow-up base](../.local-artifacts/restructure-d/d2-20-isolated-engine-followup-base.log) · [Follow-up moved](../.local-artifacts/restructure-d/d2-20-isolated-engine-followup-moved.log) · [Picker base](../.local-artifacts/restructure-d/d2-20-isolated-engine-picker-base.log) · [Picker moved](../.local-artifacts/restructure-d/d2-20-isolated-engine-picker-moved.log)
- Multi-agent passed its isolated run on both trees. Native resume passed once and failed twice on each tree across the full and isolated runs, with the same 10-second request timeout at line 562. Both signatures are pre-existing and remain open. [Multi-agent base](../.local-artifacts/restructure-d/d2-20-isolated-multi-agent-base.log) · [Multi-agent moved](../.local-artifacts/restructure-d/d2-20-isolated-multi-agent-moved.log) · [Resume base](../.local-artifacts/restructure-d/d2-20-isolated-native-resume-base.log) · [Resume moved](../.local-artifacts/restructure-d/d2-20-isolated-native-resume-moved.log)
- The isolated watchdog passed on both sides. Run 20 meets baseline parity with no move-only failure and no product fix. The working tree stays at **35** reviewed boundaries from the **55** baseline. [Base watchdog](../.local-artifacts/restructure-d/d2-20-isolated-watchdog-base.log) · [Moved watchdog](../.local-artifacts/restructure-d/d2-20-isolated-watchdog-moved.log)
- **Open offline product bug.** A plain unmodified shell requested the Google Fonts CSS from `features/appearance/src/themes/glide/theme.css:5`, injected at startup by `features/appearance/src/react/runtime.ts`. When the synthetic network held that stylesheet open, the Apps link had mounted but the document stayed `interactive` and the load promise stayed pending. An offline abort let it reach `complete`. A stalled CDN therefore delays native renderer load completion even though the shell can mount. The appearance files were not changed. [Plain-shell probe](../.local-artifacts/restructure-d/d2-20-font-load.log)

### Run 21 — Chat Node

- Baselines use the same checkout before/after extraction, common preload, fresh local profiles, and ports 5630–5639. Antigravity's fixture gets a repo-local home, profile and port plan. Caller landing opts into the allowed loopback Preview listeners. No dock-parity test changed. [Antigravity baseline](../.local-artifacts/restructure-d/d2-21-before-agy.log)
- The existing named caller-landing E2E was initially red on the unmoved run-21 baseline before it even opened a browser. Its catalog assertion reported `missing-tool`, `observability.gaps` → `tool_gaps_list`. The fixture now includes the same Jini-hosted lobby tool that `tool-parity.test.mjs` already includes. The product roster, parity assertion and landing assertions are unchanged. [Fixture red](../.local-artifacts/restructure-d/d2-21-landing-fixture-red.log)
- The same caller-landing E2E then passed on the pre-move runtime, including its caller-only final-state assertions. This is a test-fixture red → green, not a product bug fix. [Fixture green](../.local-artifacts/restructure-d/d2-21-before-landing.log)
- Moved native and hosted turn runtime, session binding, SQLite history, and attachment staging into `@jenzi/chat/server`. The shell retains HTTP/SSE, the one tool registry/dispatcher, caller policy, and the existing Workspace, AINSEP, and approval callbacks. Boundary ratchet **35 → 12**. [Typecheck](../.local-artifacts/restructure-d/d2-21-tsc.log) · [Frozen offline lockfile](../.local-artifacts/restructure-d/d2-21-lockfile.log) · [Ratchet](../.local-artifacts/restructure-d/d2-21-boundaries-ci.log)
- Reuse for `features/chat/src/server/{agent,ports,index,agent-sessions,agy-setup,codex-session-store}.ts` and shell `composition/slices/chat.ts`. Tovu binds native runs via `apps/website/src/server/inbound/assistant/agent-daemon-scope-runtime.ts` and hosted turns via `apps/website/src/server/runtime/composition/modules/assistant-byok-turn.ts`. Jini 0.7.8 provides Daemon AssistantHost and PreparedToolView, Agent Runtime, owned MCP registration, and Platform durable JSON. Jenzi keeps its existing session paths and approval/connector bindings.
- Reuse for `features/chat/src/{server/chat-history.ts,server/chat-attachments.ts,attachment-policy.ts}` and shell `composition/slices/{chat-folders,execution}.ts`. Tovu uses `apps/website/src/assistant/persistence/chat-history-store.ts`, `apps/website/src/server/inbound/assistant/agent-daemon-scope-attachments.ts`, `apps/admin/src/features/fs-files/api/fs-files-api.ts`, and `apps/admin/src/features/ai-assistant/hooks/use-admin-execution-mode.hooks.ts`. Jini supplies Chat SQLite, Daemon HTTP attachments, CMS native folder picker, and Admin execution ledger. Jenzi retains its existing storage format, file limits, and shell route binding.
- All ten named gates passed before and after, one at a time. Antigravity approval, caller-only landing, live tool roster, all five Preview-status cases, Trash source drain, and Trash restore/approval. [After Antigravity](../.local-artifacts/restructure-d/d2-21-after-agy.log) · [After landing](../.local-artifacts/restructure-d/d2-21-after-landing.log) · [After roster](../.local-artifacts/restructure-d/d2-21-after-roster.log) · [Before/after gate logs](../.local-artifacts/restructure-d/)

### Run 22 — Desktop Voice and strict boundaries

- Moved voice permissions, trusted-sender IPC and owner preload bundling to `apps/shell/composition/desktop/`. The Voice Input package keeps the React composer. Removed the unused Add-ons placeholder and obsolete Chat server owner entries. The checked boundary ratchet is **12 → 9**. [Ratchet](../.local-artifacts/restructure-d/d2-22-boundaries-ci.log) · [Frozen offline lockfile](../.local-artifacts/restructure-d/d2-22-lockfile.log)
- Reuse for `composition/desktop/{speech-host.ts,speech-preload.ts,owner-preload.mjs}`. Tovu registers and scopes native speech in `apps/desktop/src/main/index.ts` and uses its shell speech preload. Installed Jini 0.7.8 Voice provides `registerNativeSpeechIpc`, `exposeNativeSpeechBridge` and the unavailable-port adapter. Only Jenzi's existing window permissions and preload binding live in the host. Tovu's `development/scripts/check-feature-ranks.mjs` and `.dependency-cruiser.mjs` inform the boundary direction. Jenzi keeps its existing checker and does not introduce a dependency.
- Both named gates passed before and after. [Skills before](../.local-artifacts/restructure-d/d2-22-before-skills.log) · [Skills after](../.local-artifacts/restructure-d/d2-22-after-skills.log) · [Electron speech before](../.local-artifacts/restructure-d/d2-22-before-speech.log) · [Electron speech after](../.local-artifacts/restructure-d/d2-22-after-speech.log)
- Renderer HTTP probes returned 403 for all three new desktop modules. The Electron gate independently confirmed that only the owner shell has speech IPC. [Renderer probe](../.local-artifacts/restructure-d/d2-22-desktop-asset-scope.log)
- **Strict zero remains open.** `--strict` exited 1 with nine reviewed feature-to-app edges in the held Workspace/Starter seam. `server/projects.ts` still imports shared contracts, dependency installation, and the turn journal (3). `server/starter.ts` imports shell package metadata and shared contracts (2). Workspace `hooks.ts` imports page context, shared contracts, and shell pages (3), and `index.tsx` imports shared contracts (1). Their ownership and the shrink-only CI gate remain intact. Clearing these crosses the held run 16 seam. [Strict inventory](../.local-artifacts/restructure-d/d2-final-boundaries-strict.log)

### Batch D2 final checks

- Shell typecheck, frozen offline lockfile verification, boundary CI against the original 55-entry snapshot, all four boundary checker tests, and `git diff --check` passed. [Typecheck](../.local-artifacts/restructure-d/d2-22-tsc.log) · [Lockfile](../.local-artifacts/restructure-d/d2-22-lockfile.log) · [Boundary CI](../.local-artifacts/restructure-d/d2-final-boundaries-ci.log) · [Boundary tests](../.local-artifacts/restructure-d/d2-final-boundaries-test.log)
- The detached baseline worktree was removed and the test lock was released. The candidate stays uncommitted. No downloads, staging, commits, stash, reset, or pushes. The existing dock test, fonts, Workspace source/watch/undo, Trash source drain, and Jini-bound files were left unchanged. [Worktree check](../.local-artifacts/restructure-d/d2-final-worktrees.log)
- Questions for Tovu. None for these moves. The owner decision about workspace-specific engine selection, the shared dock timing failures, and the offline stylesheet remain open.
