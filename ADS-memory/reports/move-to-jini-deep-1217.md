# What in Jenzi should live in Jini: deep audit, 2026-12-17

Read-only sweep (rg, wc, reads). Nothing run. Excludes node_modules, dist, ADS-memory, AI-Dev-Shop.
Starting point: `reports/hand-rolled-vs-jini-1217.md` (14 rows, cited here as "R#"). Those are NOT redone.
Checked against `Jini/CAPABILITIES.md` and `Jini/packages/*/src`. Sibling grep covered Tovu, Open-Marketing, DoItForMe (DIFM), kUInetic, Sanaa Studio, AIfolio.
"Built" = working code in Jenzi today. "Planned" = only an idea or stub.

Honest note on reach: no sibling app uses Expo, adb or EAS (grep of package.json and src). So the phone/Expo group helps Jenzi-like builder apps only. It is a Jini package only if the owner wants more React/Expo builder apps.

## 1. Ranked candidates (highest value first)

| # | Jenzi path (lines) | What it does | Other apps that would use it | App-specific parts to port | Jini has it? | Conf. | Status |
|---|---|---|---|---|---|---|---|
| 1 | `features/observability/src/server/log-buffer.ts` (127) + `log-file.ts` (152) = 279 | Ring buffer of server log lines, secret redaction on write, rotating log file, tail reader. Same as R10. | Tovu already has the original: `Tovu/apps/website/src/platform/server-logs/{log-buffer,log-file}.ts` plus unit tests. Any Node app with an admin log view. | Jenzi paths and the log source tags | **No.** `diagnostics/src/server-logs/read-server-logs.ts` and the `ServerLogBuffer` contract (core/contracts/site/platform-server-logs) exist. The buffer and file sink do not. (`memory/log-buffer.ts` and `agent-runtime/log-file.ts` are different things.) | high | Built, in two apps |
| 2 | `evals/lib/*` real-AI runner: `run-suite.mjs` 288, `opencode-receipt.mjs` 318, `subq-lock.mjs` 77, `engine-plan.mjs` 47, `opencode-plan.js` 16, `report.mjs` 25, `trace.mjs` 49, `chat-check.mjs` 271, `test-app*.mjs` ~600 (about 1,700 total) | Drives the real shell in a browser, picks the model, locks the run slot, reads the OpenCode session receipt, writes a trace and a report. | **DIFM and DIFM-free-models** carry a parallel copy: `DoItForMe/evals/{run.mjs,lib/drive,trace,server,state-checks,watch-window}` (trace.mjs differs by ~267 diff lines, so a fork of the same idea). Tovu and OM run real-AI checks by hand. | Jenzi scenarios, `opencodeEvalModel`, shell start, check lists | **No** eval harness package. `rg` finds no runner in Jini. | med (shape is shared, scenario code is not) | Built, forked at least twice |
| 3 | `apps/shell/server/local-access.ts` (159) | Open/locked local access policy | Tovu desktop, any local daemon app | Opaque-origin plugin frames, raw `node:http` adapter | **Yes**, `@jini-ai/http-kit/local-access` | high | **Duplicate: R1.** Listed only because it is the biggest existing duplicate. Jini gap: opaque-origin allow-list and a raw-node adapter. |
| 4 | `features/chat/src/server/engine-liveness.ts` (62) + `stream-liveness.ts` (20) = 82 | While an engine is silent, sample `ps` CPU time of its process tree and count that as progress. Count every stream event as progress, except the daemon's own `slow_running` notice. | Every app that runs a local agent CLI (Tovu desktop chat, DIFM, OM agent). All hit "silent for minutes composing a big tool call". No sibling has this code (grep: only Jenzi). | Nothing app-specific. Pure functions with injected `sample` and timers. Only the `slow_running` name is a daemon contract. | **Partly.** `@jini-ai/daemon` has `createInactivityWatchdog` (Jenzi uses it in `turn-limit.ts`). The CPU-liveness sampler and the "events are progress" wrapper do not exist. | high | Built |
| 5 | `features/preview/src/server/expo-*` (expo-cache 376, expo-phone 373, expo-phone-lan 239, expo-preview 116, expo-go-modules 40, expo-host 33, expo-web-capture 59) + `build-cache.ts` 202 + `eas-build.ts` 190 + `eas-history.ts` 69 = about 1,700 | Starts Metro, builds web and phone bundles, caches exports, runs EAS cloud builds with history. | No sibling uses Expo today. Future Jenzi-family builders (DIFM-style) could. | Jenzi preview contract types, profile paths, approval cards | **No.** `rg expo` in Jini finds only unrelated hits. `rn-app-modules` is notifications/settings/sync, not preview. | med (generic, but one consumer) | Built |
| 6 | `apps/shell/server/android-driver.ts` (152) + `android-phone.ts` (111) + `features/preview/src/server/phone-usb.ts` (56) + `phone-logs.ts` (29) = 348 | adb driver pinned to a device serial, env scrubbed, typed input escaped, logcat and screenshot capture, per-Metro consent. The code comment says "As in Jini's Android driver". | Any app that tests on a USB Android phone | Consent tied to Jenzi's owner panel and Expo PID | **Maybe.** The comment names a Jini Android driver. I did not find it under `packages/*/src` (`rg adb` hits only tests). Needs the Jini session to confirm where it lives. | low | Built |
| 7 | `development/scripts/boundaries.mjs` (411) + `workspace.mjs` (77) + `boundaries.test.mjs` (207) | Import-boundary checker: renderer/server/package layers, node builtins, baseline file. Uses the TypeScript compiler API for parsing (not a type check). | Tovu has its own (`check-feature-ranks.mjs` + dependency-cruiser) and a boundary baseline. Open-Marketing likely wants the same. | Layer paths `apps/shell/src/features/`, `apps/shell/server/`, the baseline | **Partly.** `@jini-ai/devops/checks/*` has hardwiring, env-access, package-lock, quality-gates. No feature-layer import rule engine. | med | Built, two forks (Jenzi, Tovu) |
| 8 | `development/ci/check-tool-coverage.mjs` (82) + `om-gate.mjs` (30) + `tool-evidence.mjs` (24) + `suite-plan.mjs` (27) | CI gate: every tool in the catalog needs passing evidence, with an allowlist and a base compare. | Any app that exposes AI tools (Tovu, OM, DIFM) | Scope names (`lobby`, `workspace`, ...) | **Partly.** `devops/checks/coverage/` exists, but that is code coverage. Tool-evidence coverage is not there. | med | Built |
| 9 | `apps/shell/src/shared/preview-errors.mjs` (122, redactor at lines 11-17) | Browser-side redactor that gets injected as source into an untrusted preview page. | Any app that previews generated pages | Preview error shape | **No** serializable browser redactor. This is the Jini gap in R9. | med | Built |
| 10 | `features/observability/src/server/memory-snapshot.ts` (192) + `memory-tool.ts` (26) | Pull-only memory and process-tree report built on Jini process readings, with per-owner attribution (Metro, engine). | Tovu desktop, DIFM | Which child processes are "owned" (Metro, Expo, engine) | Primitives yes (`platform/process-top-footprint`, `collectProcessTreePids`). The attribution policy layer: no. | low-med | Built |
| 11 | `features/chat/src/server/native-cleanup.ts` (47) | Classifies the result of stopping an owned native child: stopped, survived, or unknown (a swallowed census error is not proof). | Any app that stops engine children | Almost none | **Close.** It wraps `@jini-ai/platform/process` `stopProcesses`. The classifier itself is not exported. | med | Built |
| 12 | `apps/shell/server/write-batch.ts` (20) + `app-test-layout.ts` (21) | Size limit for one `write_files` tool call, because one huge call looks like a stall. | Every assistant that writes files | The numbers | **No.** Tiny; could be an option on a Jini file-write tool. | low | Built |
| 13 | `features/chat/src/server/agent-sessions.ts` (56) | Binds a native session ID to launch selection, tool exposure and store, so a resume never crosses engines. | Chat apps that resume native sessions | Key fields | **Unknown.** Check `@jini-ai/chat` session store. | low | Built |
| 14 | `apps/shell/server/dependencies.ts` (302) + `shared-package-tree.ts` (72) | Approved-registry add-package with exact pins and lockfile checks, Expo SDK range support. | Any builder app | Expo SDK specifics, Jenzi paths | **No** (only `devops/checks/package-lock.ts`, a check, not an installer). | low | Built |
| 15 | `features/store-publishing/src/server/*` (352 lines, stub) | Play and App Store publish, state, status. Owner decided "two plugins, design first". | Future Jenzi-family builders | All of it is a stub with fixture IDs (`org.fixture.*`) | **No.** Nothing for App Store Connect or Google Play in Jini. Plan to build as the two Jini-side plugins. | high that it belongs in Jini; nothing to move yet | **Planned** (stub only) |
| 16 | `apps/shell/server/workspace-approvals.ts` (55) | Pending decision tickets with per-window fan-out. | Multi-window apps | `WindowEvent` type | **Partly:** R11 (surface-exchanges has no per-window broadcast). | low-med | Built. Same as R11, listed for completeness. |

Not ranked as separate candidates because Jini already has them and Jenzi mostly just uses them: shipping (cloudflare 146, github 336, publish 184, pages-*). Those already sit on `@jini-ai/devops/deploy` kits and agent-plugin manifests. The remaining glue is Jenzi-specific (see section 3).

**Total: 16 candidates** (3 of them are duplicates of rows already in R, listed for context).

## 2. Duplicates of Jini (new rows beyond R1-R14)

| # | Jenzi path (lines) | Duplicates | Jini export | Conf. |
|---|---|---|---|---|
| N1 | `features/chat/src/server/native-cleanup.ts` (47) | Part of the process-stop outcome logic | `@jini-ai/platform/process` `stopProcesses` already returns `remainingPids` and a census error. Jenzi only maps it. Low overlap: keep as a thin mapper, or ask Jini to export the classifier (row 11). | low |
| N2 | `apps/shell/server/turn-limit.ts` (44) | Owner turn limit and tool heartbeat wrapped around Jini's watchdog | `@jini-ai/daemon` `createInactivityWatchdog` is used already. The remaining `whileToolRuns` heartbeat could be an option on the daemon's tool executor. | low |
| N3 | `evals/lib/subq-lock.mjs` (77) + `features/chat/src/server/ports.ts` lease logic | A time-limited lease file with a HOLD error | `@jini-ai/platform/fs` `createDirectoryRunningLock` (PID running leases) | low-med |
| N4 | `features/design/src/server/store.ts` (214) trash tombstone (`TrashRecord`) and `features/trash` | Soft delete with restore | `@jini-ai/cms/trash` `createTrashService` (Tovu website uses it). Covered partly by R14, but the design store defines its own tombstone type. | low-med |
| N5 | `features/design/src/server/{captures,preview-shots}.ts` (95+95) | Browser capture of pages to PNG | `@jini-ai/canvas/adapters/browser-capture` `createBrowserCapture` | low (Jenzi captures Expo web, needs a check) |
| N6 | `features/design/src/*` (about 2,000 lines: board, screens, undo per turn, drawing marks) | A design canvas with revisions, restore, flow, tokens | `@jini-ai/canvas` `createDesignCanvas` (CAPABILITIES says "host app" is the user, and Jenzi design does not import it: `rg createDesignCanvas features/design` found nothing). Big possible swap; needs a spike first. | low-med |
| N7 | `apps/shell/server/package-confirmation.ts` (79) + `tool-approval.ts` (47) | Wrappers that protect against Jini ticket behaviour | Comments say Jini consumes a ticket on any redemption and treats thrown errors as internal. These are Jini-gap workarounds, not duplicates. Log in `ignored-errors.md`. | med |
| N8 | 6 raw `new DatabaseSync` + PRAGMA sites | Already noted in R's "checked and fine" list | `@jini-ai/db/sqlite` `openSqliteConnection` | high, but low value |

**Duplicates beyond R: 8 rows** (N1 and N2 are thin wrappers, N7 is a gap workaround, so the clear-cut ones are N3-N6 and N8).

## 3. Checked, stays in Jenzi (app-specific)

- `apps/shell/server/api.ts` (1,472), `project-tools.ts` (1,420), `projects.ts` (721): Jenzi's own routes, tool catalog and project model. (Reader/router parts are R12.)
- `agent-guidance.ts` (320), `tool-parity.ts` (259), `starter.ts` (223), `add-face.ts` (123), `move-feature.ts` (124): Jenzi guidance, tool names and starter app layout.
- `app-code-checks.ts` (106), `run-app-tests.ts` (53), `app-tests.ts` (71): checks on apps Jenzi generates.
- `ainsep-tools.ts`, `ainsep-bridge.ts`, `browser*.mjs`: AINSEP browser tools, already on Jini mcp federation.
- `desktop.mjs`, `desktop-brand.mjs`, `electron-builder.yml`: the Electron shell. Desktop = browser parity rule; Tovu desktop has its own.
- `daemon-http.ts`, `local-server*.ts`, `start.mjs`: composition roots. They glue Jini kits.
- `features/chat/src/react/*` (1,890): thin hooks over `@jini-ai/chat` and `@jini-ai/admin`. Only `retry-turn.ts` (108, a tab-local correlation ID) is Jenzi policy.
- `features/preview/src/server/phone-bridge*.ts`, `phone-dev.ts`, `phone-inspector.ts`, `phone-sync.ts`, `phone-diagnostics.ts`, `linked.ts` (582): Jenzi's own phone bridge protocol and linked export.
- `features/shipping/*` (1,553): already built on Jini deploy and source-control kits; what is left is Jenzi's plan and receipt shape.
- `features/app-backend`, `features/secrets`, `features/ai-providers`, `features/integrations`, `features/plugins`, `features/agent-plugins`, `features/skills`, `features/appearance`, `features/terminal`, `features/voice-input`, `features/sidebar-links`, `features/settings`: slices that wire Jini packages. Nothing left to lift except what R1-R14 list.
- `apps/shell/src/shared/{preview-storage,workspace-stream,workspace-events,shell-pages,contracts}.*`: shell UI wiring for sandboxed previews.
- `apps/shell/e2e/*.mjs` helpers (fixtures, desktop-launch, fake-expo-install, package-registry-fixture): tied to Jenzi pages; the registry fixture (117) could go to a Jini testkit if a second app needs it. Low value.
- `development/phone-qa/*` (about 1,000): Jenzi phone test rig (device.sh 412).
- `apps/shell/__tests__/*`: Jenzi unit tests with no shared helper file.

## 4. Suggested order for the Jini session

1. Row 1 (log buffer + file sink): Tovu already has it; one move, two apps.
2. Row 4 (engine CPU-liveness + stream-liveness): small, clean, a real stall fix for every agent app.
3. Row 2 (eval runner): needs the owner's call. DIFM and Jenzi forked it.
4. Rows 7 and 8 (boundary checker, tool-evidence gate): Tovu and Jenzi forked these.
5. Rows 5 and 6 and 15 only if the owner wants more React/Expo builder apps.

## 5. Placement: where each item goes (answer to jini-e6 round 2, 12-17)

Answers jini-e6's placement-proposal.md (stress-test-2026-12-17/). "Agree" means I agree with jini-e6's proposal; where it has no row, I propose one.

| Item | Goes to | Kind | Agree? | Why |
|---|---|---|---|---|
| 1 log buffer + rotating file + tail | @jini-ai/diagnostics | library | agree | Tovu has the same code; pure Node, only paths are config |
| 2 evals/lib real-AI runner | NEW dev-only @jini-ai/testing | new package | agree | 4 copies. Scenarios, checks and shell start stay in each app behind a driver port |
| 3 local-access.ts (R1) | fix @jini-ai/http-kit/local-access, then Jenzi deletes its copy | library fix | agree | needs an opaque-origin allow-list and a raw node:http adapter |
| 4 engine CPU liveness + stream liveness | @jini-ai/sidecar | library | partly | fine if sidecar owns supervision. "Events count as progress" belongs beside daemon's createInactivityWatchdog, which already exists |
| 5 Expo/EAS/build-cache | stays in Jenzi | keep | agree | no second user; revisit if another React/Expo builder appears |
| 6 adb/Android driver (348) | agent-plugins/computer-use (phone), always approval, adb fake beside it | agent plugin | agree | the Expo/Metro consent link stays in Jenzi as a port |
| 7 boundaries.mjs import-layer checker | @jini-ai/devops/checks | library | (not in proposal) | Tovu has a fork; layer paths and baseline are config |
| 8 tool-coverage CI gate | tool catalog (tool-description work) | library | agree | the same gate the findability test needs |
| 9 preview-errors browser redactor | @jini-ai/core redaction, also exported as injectable source text | library | agree, with that condition | it runs inside an untrusted page, so it must serialize |
| 10 memory-snapshot attribution | stays in Jenzi | keep | (not in proposal) | primitives are already Jini; which children are "owned" is app policy |
| 11 native-cleanup classifier | @jini-ai/platform/process, exported next to stopProcesses | library | (not in proposal) | small, and every app stopping engines needs "stopped / survived / unknown" |
| 12 write-batch size cap | option on Jini's file-write tool | library | (not in proposal) | low value; moves only with that tool |
| 13 agent-sessions binding | check @jini-ai/chat first | hold | (not in proposal) | may already exist |
| 14 dependencies.ts installer | stays in Jenzi | keep | (not in proposal) | specific to Expo SDK |
| 15 store publishing (stub) | agent-plugins/google-play and agent-plugins/app-store; fakes in @jini-ai/testing | agent plugin | agree | owner 12-11: two plugins, design first; nothing to move, build in Jini |
| 16 workspace-approvals (R11) | @jini-ai/daemon/surface-exchanges, plus per-window broadcast | library fix | (not in proposal) | then Jenzi deletes its copy |
| N3 subq-lock / free-model slot | @jini-ai/testing, using platform/fs createDirectoryRunningLock | library | agree | every app's eval runs need the same slot gate |
| N4 trash tombstones | swap to @jini-ai/cms/trash | swap | (not in proposal) | Tovu already uses it |
| N5 design captures | swap to @jini-ai/canvas browser-capture | swap | (not in proposal) | needs a check that it handles Expo web |
| N6 design board | spike against @jini-ai/canvas createDesignCanvas | hold | (not in proposal) | big; spike before deciding |
| N7 package-confirmation / tool-approval wrappers | Jini fix: ticket consumption semantics and thrown errors | library fix | (not in proposal) | these are workarounds; log in ignored-errors.md |
| N8 raw DatabaseSync openers | @jini-ai/db/sqlite openSqliteConnection (jini-e6 confirmed 12-17: no @jini-ai/sqlite package; proposal corrected) | swap | agree | low value |
| J33-J35 (swap round) | fix platform/fs and core pathContains; add stopProcesses `{ timeoutMs }` | library fix | (not in proposal) | blocks swaps A and B |

### What Jenzi's stress test is blocked on (build first on 12-18)
1. @jini-ai/testing: a harness that injects fakes into every scenario (Jenzi has 31 fakes but wires them into 1 scenario); an approval auto-responder with an approve/deny policy table (today the watcher throws on any card that isn't a package download); and a screenshot plus page text on every UI timeout.
2. Free-model admission: Jini agent-runtime engine/model selection (Jenzi plan free-models-adopt-jini-runtime-1217.md). Today the eval profile admits only subq/subq-savant-1.4, and the picker hides it without a key.
3. Tool-description template + lint + findability test (also fixes 20 stale tool names and 0 searchKeywords).
4. Shared failure record: without it a failed case reports "Jenzi could not finish this reply" and no cause.
Helpful, not blocking: engine CPU liveness (item 4), because slow free models get killed as stalls (DeepSeek hung 15 min today).
