# Jenzi test coverage, December 22

Partial run on `4c1c3766` using Node `v24.22.3`. CI planned 218 files across 4 shards. 79 files started and 68 returned a test count. Completed counts are **356 passed, 1 failed, 0 skipped**, with 1 cancelled and 0 marked todo. Counts come from TAP and Vitest JSON. Interrupted files can report failures before a final count.

## Coverage

| Area | Files with records / all | LCOV lines | LCOV branches | All executable lines | All branches, estimated | Executable lines uncovered |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Total** | 246/397 | 19,476/27,075 (71.93%) | 4,250/5,437 (78.17%) | 12,906/27,573 (46.81%) | 4,250/8,785 (48.38%) | 14,667 |
| Server | 79/83 | 7,444/10,576 (70.39%) | 1,678/2,209 (75.96%) | 5,282/7,993 (66.08%) | 1,678/2,232 (75.18%) | 2,711 |
| Shell UI | 14/57 | 778/1,035 (75.17%) | 179/213 (84.04%) | 416/2,722 (15.28%) | 179/1,064 (16.82%) | 2,306 |
| Desktop entry points | 0/2 | 0/0 (—) | 0/0 (—) | 0/267 (0.00%) | 0/138 (0.00%) | 267 |
| Examples | 1/20 | 32/99 (32.32%) | 2/2 (100.00%) | 19/728 (2.61%) | 2/230 (0.87%) | 709 |
| agent-plugins | 9/12 | 377/691 (54.56%) | 75/89 (84.27%) | 255/632 (40.35%) | 75/158 (47.47%) | 377 |
| ai-providers | 8/14 | 350/507 (69.03%) | 62/78 (79.49%) | 240/711 (33.76%) | 62/202 (30.69%) | 471 |
| app-backend | 7/11 | 542/752 (72.07%) | 94/117 (80.34%) | 304/810 (37.53%) | 94/254 (37.01%) | 506 |
| appearance | 5/12 | 253/558 (45.34%) | 25/36 (69.44%) | 152/1,021 (14.89%) | 25/254 (9.84%) | 869 |
| apps | 2/5 | 309/309 (100.00%) | 117/130 (90.00%) | 194/376 (51.60%) | 117/165 (70.91%) | 182 |
| chat | 25/32 | 1,969/3,148 (62.55%) | 508/656 (77.44%) | 1,213/2,690 (45.09%) | 508/882 (57.60%) | 1,477 |
| design | 8/14 | 1,184/1,346 (87.96%) | 162/232 (69.83%) | 885/1,576 (56.15%) | 162/513 (31.58%) | 691 |
| integrations | 7/9 | 433/532 (81.39%) | 47/64 (73.44%) | 310/507 (61.14%) | 47/70 (67.14%) | 197 |
| observability | 6/9 | 294/511 (57.53%) | 18/25 (72.00%) | 97/474 (20.46%) | 18/101 (17.82%) | 377 |
| plugins | 11/13 | 421/673 (62.56%) | 29/35 (82.86%) | 225/612 (36.76%) | 29/113 (25.66%) | 387 |
| preview | 29/46 | 3,316/3,715 (89.26%) | 1,017/1,201 (84.68%) | 2,062/3,561 (57.91%) | 1,017/1,759 (57.82%) | 1,499 |
| secrets | 3/6 | 253/398 (63.57%) | 51/88 (57.95%) | 177/507 (34.91%) | 51/162 (31.48%) | 330 |
| settings | 0/3 | 0/0 (—) | 0/0 (—) | 0/102 (0.00%) | 0/8 (0.00%) | 102 |
| shipping | 11/15 | 1,081/1,401 (77.16%) | 154/229 (67.25%) | 798/1,205 (66.22%) | 154/276 (55.80%) | 407 |
| sidebar-links | 0/1 | 0/0 (—) | 0/0 (—) | 0/51 (0.00%) | 0/20 (0.00%) | 51 |
| skills | 5/7 | 179/225 (79.56%) | 11/11 (100.00%) | 142/291 (48.80%) | 11/34 (32.35%) | 149 |
| store-publishing | 11/13 | 163/375 (43.47%) | 11/11 (100.00%) | 75/297 (25.25%) | 11/33 (33.33%) | 222 |
| terminal | 1/4 | 21/30 (70.00%) | 3/3 (100.00%) | 13/167 (7.78%) | 3/64 (4.69%) | 154 |
| trash | 2/4 | 45/160 (28.12%) | 3/3 (100.00%) | 24/144 (16.67%) | 3/5 (60.00%) | 120 |
| voice-input | 2/5 | 32/34 (94.12%) | 4/5 (80.00%) | 23/129 (17.83%) | 4/48 (8.33%) | 106 |

Node’s LCOV columns use its own line and branch totals on files with records. The all-file line columns count lines with runtime syntax in tracked JS and TS and non-comment SQL lines. A missing record contributes zero hits. The branch estimate adds static branch outcomes for files without LCOV, including conditionals, short-circuit expressions, optional chains, loops and switch cases. Static branches and V8 ranges count different things. LCOV-only is the comparison column for the earlier run.

The run uses CI’s per-file commands, skip patterns, profiles and ports, with `--experimental-test-coverage` and `lcov` for Node tests. I merged 594 V8 snapshots by source and range using Node’s coverage merger, including children and Vitest workers, then emitted merged LCOV. 62 snapshots came from stranded or still-active Node coverage directories. 0 JSON snapshots could not be read and 0 script records could not be mapped in this tally. Vitest used the repo config plus an external coverage hook. Playwright’s pinned download returned `403 Domain forbidden`, so the run used Cloud Chromium `156.0.8078.79` with a short browser socket directory. Later shards used separate loopback namespaces to keep their original ports. CI’s separate desktop, linked starter and eval jobs were outside this suite command.

### Scope

`git ls-files` found 590 paths in scope. The table includes 397 JS, TS and SQL source files. There are no tracked files under `packages/`. The desktop entry points are the top-level shell MJS files.
- 58 tests and test support paths. Test files and harnesses under test directories, plus feature `src/testing/`.
- 50 JSON paths. Manifests, locks, config and data have no V8 source lines.
- 6 declarations paths. Type declarations have no executable statements.
- 18 type-only or empty paths. Type declarations, type re-exports and empty modules have no runtime syntax.
- No tracked generated JS bundle was identified. The other tracked assets are CSS, HTML, Markdown, licenses and an ignore file. They contribute no V8-executable lines. The HTML files contain no inline JavaScript. SQL line counts show the unmeasured schema files as zero under the requested missing-record rule.

## Largest executable-line gaps

| Source | Coverage | Uncovered | What the code does |
| --- | ---: | ---: | --- |
| `features/chat/src/react/hooks.ts` | 6.33% | 562 | Scopes chat history and model choices, migrates browser history, starts and follows replies, and reattaches after reconnect. Zero-hit functions include `ReplyHttpError`, `replyRequest`, `pauseReply`. |
| `apps/shell/server/api.ts` | 71.46% | 351 | Admits owner and agent requests and handles reply streams, workspace approvals, Expo setup and preview lifecycle. Zero-hit functions include `oversizedJson`, `ReplyExecutionError`, `ownerDecision`. |
| `apps/shell/server/project-tools.ts` | 52.34% | 326 | Dispatches project actions and gates navigation, changes, tools and approvals by the current app and window. Zero-hit functions include `asksToStay`, `openShellPage`, `runShellNavigation`. |
| `features/chat/src/react/index.tsx` | 0.00% | 325 | Builds the dock, creation and new-chat controls, attachment intake, settings and inline approvals. |
| `features/design/src/react/hooks.ts` | 0.00% | 303 | Creates and edits boards and screens, saves canvas changes and sends selected work to chat. |
| `apps/shell/src/features/workspace/hooks.ts` | 0.00% | 292 | Keeps editor drafts, source selection and builds in sync and sends undo, test and face-change requests. |
| `examples/linked-task-list/jenzi-check.mjs` | 0.00% | 256 | Runs the starter's source checks with a worker and reports type and source-boundary errors. |
| `features/appearance/src/react/hooks.ts` | 0.00% | 239 | Loads and edits themes, applies and persists changes and imports and exports theme packages. |
| `apps/shell/desktop.mjs` | 0.00% | 223 | Starts the Electron owner window, opens preview windows and handles focus, capture and shutdown. |
| `apps/shell/server/tool-parity.ts` | 0.00% | 215 | Checks the registered, advertised and callable tool sets and records differences. |
| `features/preview/src/react/hooks.ts` | 0.00% | 215 | Connects preview views to workspace state and handles refresh, opening and repair. |
| `apps/shell/src/app/Shell.tsx` | 0.00% | 212 | Composes routes, dashboard, top bar, assistant and app panels, and routes preview repair. |
| `features/appearance/src/react/index.tsx` | 0.00% | 203 | Renders theme previews, package import and export, and the package guide. |
| `apps/shell/src/app/hooks.ts` | 0.00% | 202 | Connects shell navigation, selected app state and actions to shell APIs. |
| `apps/shell/server/projects.ts` | 66.08% | 174 | Binds app source, revision, preview and shipping services and handles app removal. Zero-hit functions include `hasMobile`, `initializeFeature`, `mobileBackup`. |
| `features/preview/src/react/expo-page.tsx` | 0.00% | 169 | Renders phone and Expo readiness, signing and build controls for the selected app. |
| `apps/shell/src/features/workspace/index.tsx` | 0.00% | 167 | Renders Code, Diff and Preview, app tests, file editing and the undo review dialog. |
| `features/appearance/src/server/appearance.ts` | 33.47% | 165 | Reads, validates and stores themes and fonts, including assets imported in theme packages. Zero-hit functions include `themeFile`, `fail`, `hasCode`. |
| `features/chat/src/react/approval-hooks.ts` | 0.00% | 164 | Binds approval cards to the current window, watches offers and sends or cancels owner decisions. |
| `features/appearance/src/react/runtime.ts` | 0.00% | 161 | Applies theme styles and fonts to the browser, with cleanup on changes. |
| `features/preview/src/react/preview.tsx` | 0.00% | 156 | Renders web and phone preview surfaces and their loading, failure and recovery controls. |
| `features/app-backend/src/react/hooks.ts` | 0.00% | 150 | Handles owner setup, login and logout, member provisioning and backend controls. |
| `features/ai-providers/src/react/hooks.ts` | 0.00% | 149 | Loads and saves execution settings, resolves the current model and streams agent inventory. |
| `features/design/src/react/index.tsx` | 0.00% | 134 | Renders the canvas, board and screen controls, local capture and undo. |
| `features/preview/src/react/preview.hooks.ts` | 0.00% | 130 | Tracks the displayed preview artifact, connects update streams and reports runtime faults. |

Rank and percentage use executable lines. Named zero-hit functions were matched by name to the source using FN/FNDA data. Mapped line and branch offsets can drift after TypeScript transforms.

## Files with no Node coverage record

151 files have no Node record. **B** means browser-only in the runtime import graph. **M** means mobile-only. **W/M** means shared by the web and mobile example. **seen** means a successful browser source request was observed, which shows loading but gives no execution counts. An unmarked path has no observed Node record or browser request. Files can also be read as data, bundled, or loaded before HTTP observation began, so a missing record alone cannot prove no test loaded a file.
- `apps/shell/` `desktop-brand.mjs`, `desktop.mjs`
- `apps/shell/server/` `ainsep-agy.mjs`, `browser.mjs`, `mcp-observer.mjs`, `tool-parity.ts`
- `apps/shell/src/app/` `Shell.tsx` B/seen, `browser-telemetry.ts` B/seen, `history.hooks.ts` B/seen, `hooks.ts` B/seen, `main.tsx` B/seen
- `apps/shell/src/composition/` `add-ons.tsx` B/seen, `sidebar.tsx` B/seen
- `apps/shell/src/composition/app-nav/` `index.tsx` B/seen
- `apps/shell/src/composition/slices/` `agent-plugins.tsx` B/seen, `app-admin-sections.ts` B/seen, `app-backend.tsx` B/seen, `appearance.tsx` B/seen, `apps.tsx` B/seen, `chat.hooks.ts` B/seen, `chat.tsx` B/seen, `confirmation.hooks.ts` B/seen, `design.tsx` B/seen, `integrations.tsx` B, `local-server-worker.ts` B/seen, `local-server.hooks.ts` B/seen, `observability.hooks.ts` B/seen, `observability.tsx` B/seen, `plugin-kit.tsx` B/seen, `plugins.tsx` B/seen, `preview.tsx` B/seen, `secrets.tsx` B/seen, `settings.hooks.ts` B/seen, `settings.tsx` B/seen, `shipping.hooks.ts` B/seen, `shipping.tsx` B/seen, `skills.hooks.ts` B, `skills.tsx` B, `store-publishing.tsx` B/seen, `terminal.tsx` B/seen, `trash.tsx` B/seen, `workspace.tsx` B/seen
- `apps/shell/src/features/workspace/` `hooks.ts` B/seen, `index.tsx` B/seen
- `apps/shell/src/shared/` `BeingBuiltPage.tsx` B/seen, `PageHeader.tsx` B/seen, `workspace-events.ts` B/seen, `workspace-stream.ts` B/seen, `workspace.worker.ts` B
- `examples/linked-task-list/core/` `api.ts` W/M, `hooks.ts` W/M, `orchestrator.ts` W/M, `state.ts` W/M
- `examples/linked-task-list/core/app/` `ErrorBoundary.tsx` W/M, `dependencies.ts` W/M
- `examples/linked-task-list/core/theme/` `tokens.ts` W/M
- `examples/linked-task-list/` `jenzi-check.mjs`
- `examples/linked-task-list/mobile/` `index.js` M, `metro.config.cjs`
- `examples/linked-task-list/mobile/src/` `App.tsx` M, `adapters.ts` M, `hooks.ts` M
- `examples/linked-task-list/web/src/` `App.tsx` B, `adapters.ts` B, `main.tsx` B
- `examples/linked-task-list/web/src/designs/` `designs.ts` B
- `examples/linked-task-list/web/src/ui/` `icons.tsx` B, `shadcn.tsx` B
- `features/agent-plugins/src/react/` `client.ts` B/seen, `hooks.ts` B/seen, `index.tsx` B/seen
- `features/ai-providers/src/` `credentials-schema.sql`, `settings-schema.sql`
- `features/ai-providers/src/react/` `SettingsExecution.tsx` B/seen, `hooks.ts` B/seen, `index.ts` B/seen, `settings-credential.hooks.ts` B/seen
- `features/app-backend/src/react/` `hooks.ts` B/seen, `index.tsx` B/seen, `records-hooks.ts` B, `records.tsx` B
- `features/appearance/src/` `index.ts`
- `features/appearance/src/react/` `hooks.ts` B/seen, `index.tsx` B/seen, `runtime.ts` B/seen
- `features/appearance/src/themes/` `fonts.ts` B/seen, `index.ts` B/seen, `jini-fallback.ts` B/seen
- `features/apps/src/` `index.ts`
- `features/apps/src/react/` `hooks.ts` B/seen, `index.tsx` B/seen
- `features/chat/src/react/` `approval-hooks.ts` B/seen, `citation-hooks.ts` B/seen, `folders.ts` B/seen, `index.tsx` B/seen, `runtime-inventory.ts` B/seen, `tool-confirmation.tsx` B/seen, `unsupported-agents.tsx` B/seen
- `features/design/src/` `index.ts`
- `features/design/src/react/` `BoardCanvas.tsx` B, `ScreenFrame.tsx` B, `capture.ts` B, `hooks.ts` B, `index.tsx` B
- `features/integrations/src/react/` `hooks.ts` B, `index.tsx` B
- `features/observability/src/react/` `hooks.ts` B, `index.tsx` B, `memory-chip.tsx` B
- `features/plugins/src/react/` `hooks.ts` B/seen, `index.tsx` B/seen
- `features/preview/src/react/` `android-phone.hooks.ts` B/seen, `android-phone.tsx` B/seen, `expo-approval.tsx` B/seen, `expo-page.tsx` B/seen, `expo-readiness.hooks.ts` B/seen, `hooks.ts` B/seen, `index.ts` B/seen, `phone-dev.hooks.ts` B/seen, `phone-dev.tsx` B/seen, `phone-diagnostics.hooks.ts` B/seen, `phone-diagnostics.tsx` B/seen, `phone-preview.hooks.ts` B/seen, `phone-preview.tsx` B/seen, `preview-window.hooks.ts` B/seen, `preview.hooks.ts` B/seen, `preview.tsx` B/seen
- `features/preview/src/server/` `linked-web-build.mjs`
- `features/secrets/src/` `index.ts`
- `features/secrets/src/react/` `hooks.ts` B/seen, `index.tsx` B/seen
- `features/settings/src/react/` `hooks.ts` B/seen, `i18n.ts` B/seen, `index.tsx` B/seen
- `features/shipping/src/` `index.ts`
- `features/shipping/src/react/` `cloudflare.tsx` B/seen, `hooks.ts` B/seen, `index.tsx` B/seen
- `features/sidebar-links/src/react/` `hooks.ts` B/seen
- `features/skills/src/react/` `hooks.ts` B, `index.tsx` B
- `features/store-publishing/src/react/` `hooks.ts` B/seen, `index.tsx` B/seen
- `features/terminal/src/react/` `hooks.ts` B/seen, `index.ts` B/seen, `panel.tsx` B/seen
- `features/trash/src/react/` `hooks.ts` B/seen, `index.tsx` B/seen
- `features/voice-input/src/react/` `browser-speech.ts` B/seen, `voice-input.hooks.ts` B/seen, `voice-jini078.ts` B/seen

## Behaviour gaps

I traced the shell, assistant bridge and local app dispatchers, including their mounted Jini route specs. I compared those with tracked route and browser assertions, requests observed in this run, and passing agent receipts. A request proves the route was reached. A catalog entry or action label alone proves neither invocation nor an assertion. Dynamic registrations, browser actions and tests interrupted before the action leave some gaps unresolved.

- Data loss and approvals. Missing focused end-to-end assertions for window loss during a pending unverified undo or delete, and for approval state when a workspace subscription ends and is opened again by a different window. Existing tests exercise scoped file deletes, unverified undo and trash restore or purge. The stream and command dispatch paths need their own checks.
- Secrets. The custom-secret editor has an unproved “Remove last value” path. Store keys have an API revoke assertion, while the “Revoke key” button has no direct click assertion. Check both against persisted state and secret redaction. Provider credential PUT and DELETE, model listing and connection probes have browser cases.
- Publishing and paid work. The suite uses fake GitHub and Cloudflare and synthetic store and Expo fixtures. Live publishing and quota consumption are unmeasured. The fakes cover plan, owner review and outcome. The store action needs a browser check for a revoked key during a pending review. I found no Jenzi payment route or payment action in scope.
- HTTP. The terminal has tests for open, list, send, interrupt and close, and the shared event stream has reconnect cases. The standalone resize and kill route variants lack focused direct request assertions. The local app listener has preview and stop coverage. I found no focused assertions for unsupported methods or an oversized inbound body at that listener. Browser-triggered Design captures, Preview shots, Ship downloads and local-server answers use indirect requests.
- Agent. The tracked tool tests check catalog and scoped calls separately. AINSEP extraction, screenshot and connected-browser enumeration have no exact tool invocation in the tracked tests under those IDs. Live vendor APIs and installed third-party catalogs vary by configuration and could not be enumerated exhaustively.
- Slash commands. The Jenzi chat dock supplies an empty Jini composer command projection. There are no Jenzi slash commands registered here. The tracked check for `--disable-slash-commands` tests the native launch argument. Composer behaviour with a typed unknown slash command has no direct shell test.
- Main UI. Workspace editor and undo, preview and repair, apps and trash, chat and history, design, settings and theme, add-ons, secrets, shipping, terminal and phone controls have tracked cases. The native Android “Disable control” action and the Store “Selected plugin guidance” disclosure lack a direct UI assertion. Preview, renderer and worker line execution needs browser coverage.

## Failures and isolated reruns

Failures below are observed test messages. Local checkout paths and generated fixture URLs, when present, are omitted from quoted diagnostics. A timeout alone does not establish a product defect.
- `agent-plugins.test.mjs` installed Agent plugin rows align the eye, hide unavailable uninstall and use a neutral linked lock — `locator.waitFor: Timeout 12000ms exceeded. Call log:   - waiting for getByRole('listitem', { name: 'Probe face' }).getByRole('button', { name: 'This is both an agent plugin and a regular plugin. It can only be turned on in the Plugins page.' }) to be visible` (isolated retry pending, Cloud timing or browser is plausible) · both Plugins tab strips sit one content inset above their first text — `1 subtest failed` (isolated retry pending, cause unconfirmed)
- `app-backend.test.mjs` member sees only their app’s published records — `page.goto: Timeout 30000ms exceeded. Call log:   - navigating to "[local fixture URL]", waiting until "load"` (isolated retry pending, Cloud timing or browser is plausible) · polish 2: Records renders a styled title link and status badge — `page.goto: Timeout 30000ms exceeded. Call log:   - navigating to "[local fixture URL]", waiting until "load"` (isolated retry pending, Cloud timing or browser is plausible)
- `app-code-checks-types.test.mjs` exported checker limits DOM types to web and ignores app tsconfig, ambient declarations and installed types — `The input was expected to not match the regular expression /Code checks passed|Local type check incomplete/. Input:  'Local type check · no dependency types\nLocal type check incomplete.\n` (isolated retry pending, cause unconfirmed)
- `appearance.test.mjs` Plain shell paints Glide in Inter Tight served by Jenzi, never by Google Fonts — `test timed out after 65000ms` (isolated retry pending, Cloud timing or browser is plausible) · Appearance switches design system, mode and font on Jini components and shell pages, live and persisted per install — `page.goto: Timeout 30000ms exceeded. Call log:   - navigating to "[local fixture URL]", waiting until "load"` (isolated retry pending, Cloud timing or browser is plausible) · Appearance imports only token-only theme.css, applies it, and exports, duplicates and removes themes — `page.goto: Timeout 30000ms exceeded. Call log:   - navigating to "[local fixture URL]", waiting until "load"` (isolated retry pending, Cloud timing or browser is plausible)
- `dock-parity.test.mjs` the dock keeps tool-only builds active past three minutes, but ends idle, disconnected and stopped builds — `page.goto: Timeout 30000ms exceeded. Call log:   - navigating to "[local fixture URL]", waiting until "load"` (failed again, Cloud timing or browser is plausible) · a form built on a blank React workspace submits by click and Enter in the actual sandbox — `locator.waitFor: Timeout 3500ms exceeded. Call log:   - waiting for getByRole('heading', { name: 'Plain form', exact: true, level: 1 }) to be visible` (failed again, Cloud timing or browser is plausible) · a reloaded workspace uses the owner’s latest engine without changing its chat thread — `locator.waitFor: Timeout 3500ms exceeded. Call log:   - waiting for getByRole('heading', { name: 'Engine A', exact: true, level: 1 }) to be visible` (failed again, Cloud timing or browser is plausible) · a reloaded workspace dock shows the owner’s saved local CLI engine — `locator.waitFor: Timeout 3500ms exceeded. Call log:   - waiting for getByRole('heading', { name: 'Engine owner A', exact: true, level: 1 }) to be visible` (failed again, Cloud timing or browser is plausible) · attachment limits are only shown on refusal — `locator.waitFor: Timeout 3500ms exceeded. Call log:   - waiting for getByRole('heading', { name: 'Dock workspace', exact: true, level: 1 }) to be visible` (failed again, Cloud timing or browser is plausible) · folder picker stages a directory and delivers it with the turn — `locator.waitFor: Timeout 3500ms exceeded. Call log:   - waiting for getByRole('heading', { name: 'Dock workspace', exact: true, level: 1 }) to be visible` (failed again, Cloud timing or browser is plausible)
- `preview-repair.test.mjs` Fix it consumes repeated clicks and stops after the same or a new repair error — `test timed out after 95000ms` (isolated retry pending, Cloud timing or browser is plausible)
- `preview-restart.test.mjs` Two active linked apps regain the same preview pairs when the isolated shell restarts. — `(empty error message)` (isolated retry pending, cause unconfirmed) · Restart refuses a stale preview record or a foreign listener on a recorded port. — `test timed out after 90000ms` (isolated retry pending, Cloud timing or browser is plausible) · An inconsistent saved linked export cannot hide a healthy app on restart. — `Jenzi shell port 5690 is in use. Set JENZI_PORT to a free port in the range.` (isolated retry pending, cause unconfirmed)
- `two-tab-nav.test.mjs` app links use unique readable slugs and old ID links still open the same app — `page.goto: Timeout 30000ms exceeded. Call log:   - navigating to "[local fixture URL]", waiting until "load"` (isolated retry pending, Cloud timing or browser is plausible) · two-tab sidebar: Agent chat stays off the sidebar but opens from Dashboard, the top bar and a bookmark — `page.goto: Timeout 30000ms exceeded. Call log:   - navigating to "[local fixture URL]", waiting until "load"` (isolated retry pending, Cloud timing or browser is plausible)
- 150 planned files have no completed count yet. The completed-count totals will change.

## Test batches in priority order


1. Cover irreversible and paid actions with fixture-backed tests for stale approval, window close and reconnect, conflicts, repeat submission, revocation, and an unchanged destination after refusal.
2. Cover credential lifecycle and signed-in routes. Include secret field removal, store key revoke, owner and member sessions, and bounded local-app requests. Assert on persisted state and public output.
3. Cover terminal HTTP variants and the AINSEP read-only tools, and record actual tool executions by scope. Exercise the unknown slash-command state through the chat composer.
4. Cover browser-only workspace, chat, design, preview, theme and settings logic with browser coverage enabled. Add focused unit checks for the highest uncovered pure logic.
5. Cover the Electron owner window and linked phone example in their own CI environments. Record renderer and host coverage separately and keep synthetic fixtures for publishing and paid builds.
