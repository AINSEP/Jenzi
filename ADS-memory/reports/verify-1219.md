# Verify the merged Jini switch

## Phase A baseline

Jenzi `8ea6310438f1b4f8c389da00e3869c0b15b4bd4a`, Node 24.22.3, pnpm 9.0.0. The frozen-lockfile install passed. The shell and features resolve their locked published Jini dependencies. The sibling Jini checkout `0ab38e5f2` installed successfully with pnpm 10.33.2. Its recursive build failed in desktop-host. The workspace has no declared Jenzi build scripts.

| Workspace area | Build | tsc | tsrs | Root Vitest pass / fail / skip | Suite load errors |
| --- | --- | --- | --- | ---: | ---: |
| `jenzi` | No script | No config | No config | — | 0 |
| `@jenzi/shell` | No script | Fail (features/store-publishing/src/server/index.ts(79,41): error TS2345: Argument of type '{ requestId: string; plan: unknown; }' is not assignable to parameter of type '{ plan: Plan; requestId: string; }'.) | Fail (features/store-publishing/src/server/index.ts(79,41): error TS2345: Argument of type '{ requestId: string; plan: unknown; }' is not assignable to parameter of type '{ plan: Plan; requestId: string; }'.) | 136 / 3 / 0 | 0 |
| `@jenzi/agent-plugins` | No script | Pass | Pass | 73 / 0 / 0 | 0 |
| `@jenzi/ai-providers` | No script | No config | No config | — | 0 |
| `@jenzi/app-backend` | No script | Pass | Fail (features/app-backend/src/react/index.tsx(8,8): error TS2882: Cannot find module or type declarations for side-effect import of './owner.css'.) | — | 0 |
| `@jenzi/appearance` | No script | No config | No config | — | 0 |
| `@jenzi/apps` | No script | No config | No config | 15 / 0 / 0 | 0 |
| `@jenzi/chat` | No script | No config | No config | 36 / 0 / 0 | 0 |
| `@jenzi/design` | No script | No config | No config | 10 / 0 / 0 | 0 |
| `@jenzi/integrations` | No script | Pass | Pass | 1 / 0 / 0 | 0 |
| `@jenzi/observability` | No script | No config | No config | — | 0 |
| `@jenzi/plugins` | No script | Pass | Pass | 43 / 0 / 0 | 0 |
| `@jenzi/preview` | No script | No config | No config | 109 / 1 / 0 | 0 |
| `@jenzi/secrets` | No script | No config | No config | 5 / 0 / 0 | 0 |
| `@jenzi/settings` | No script | No config | No config | — | 0 |
| `@jenzi/shipping` | No script | No config | No config | 12 / 0 / 0 | 0 |
| `@jenzi/sidebar-links` | No script | No config | No config | — | 0 |
| `@jenzi/skills` | No script | Pass | Pass | — | 0 |
| `@jenzi/store-publishing` | No script | No config | No config | — | 0 |
| `@jenzi/terminal` | No script | No config | No config | — | 0 |
| `@jenzi/trash` | No script | No config | No config | — | 0 |
| `@jenzi/voice-input` | No script | No config | No config | — | 0 |

Root Vitest total: 440 passed, 4 failed, 0 skipped, 0 suite load errors.

- `apps/shell/__tests__/expo-import-guard.test.ts` · move-feature accepts every import Expo supports lets a phone screen import every package in Expo's SDK list and their sub-paths · Error: Could not read Expo's bundledNativeModules.json. https://cdn.jsdelivr.net/npm/expo@58.1.1/bundledNativeModules.json: fetch failed; https://unpkg.com/expo@58.1.1/bundledNativeModules.json: fetch failed
- `apps/shell/__tests__/required-guides-live.test.ts` · reads the guides once per platform and keeps the how-jenzi-works excerpt, not the whole guide · Error: Test timed out in 60000ms.
- `apps/shell/__tests__/required-guides-live.test.ts` · loads a guide whose content and version differ from the version Jenzi was written against · Error: Test timed out in 60000ms.
- `features/preview/__tests__/phone-metro.test.ts` · resolves Expo Go packages to one SDK copy from either importer (faces) · Error: Test timed out in 5000ms.

The Expo CDN failure is environment-blocked. The three unit timeouts are being retested with the browser shards stopped. The five Node-native files reported zero Vitest tests under the root command. They ran independently with Node alongside the CI tool checks, giving 20 passed, 0 failed and 0 skipped, including 9 tests from the five workspace files.

- Standalone plugins command · 0 passed, 0 failed assertions, 0 skipped; suite discovery failed with `No test files found`. The root command registered 43 passing tests for that package.
- Linked starter · locked install, code checks and core/web/mobile tsrs passed. The installed Expo 58.1.1 catalog matched the checked-in Expo catalog byte for byte. The separate contrast browser test was environment-blocked. Native Electron and real Expo launch checks are reserved for CI under the overnight rules.
- Oxlint · 14 warnings and zero errors. Boundary check passed with 9 reviewed findings.
- Baseline V8 line, branch and function coverage and the 20 most uncovered files · collection in progress.

### Baseline CI harness and browser shard limits

The harness recorded 29 passed and 12 environment-blocked with the pinned Chromium unavailable (Cloud egress returned HTTP 403). The supported system Chromium 156 retry is running. The initial local shard attempts shared fixed ports and produced port collisions and interrupted fixture runs. Those results cannot distinguish application failures from setup failures. The shard plan contains 206 test files across four shards (106, 34, 32, 34), with two started in each shard. The hosted baseline workflow is queued.

Every blocked harness case below failed before seeing an application result with `Executable doesn't exist at .../chromium_headless_shell-1228/.../chrome-headless-shell`.
- the second picker choice reaches the scripted CLI and its own SQLite trace
- Fix it admits the chosen Codex model even while its picker save is pending
- scripted Codex creates, actually lands, then edits the same app with two recorded revisions
- saved repair seeds recover through the real action · broken-react-runtime
- saved repair seeds recover through the real action · broken-linked-web
- phone checkpoint waits for owner Start and the requested revision, including after a stale QR
- phone repair seed keeps the checked snapshot, repairs once and restarts from saved source
- phone diagnostics report the checked revision and only a current alert
- readQr reports a pre-existing alert on timeout but still fails on a new one
- Pocket Notes requires the imported Expo switch and reversible filtering in the rendered screen
- cold phone cases require a scoped SDK answer before the exact revision
- the sandbox reviews real mockups and checks restore, ZIP, fake providers and the rendered pre-dispatch failure

## JINI BUGS

- @jini-ai/desktop-host@0.7.31, packages/desktop-host/src/protocol.ts:65:65, TS2304 Cannot find name 'HeadersInit' when building sibling Jini at 0ab38e5f2.
