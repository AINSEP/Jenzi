# Verify the merged Jini switch

## Phase A baseline

Jenzi `8ea6310438f1b4f8c389da00e3869c0b15b4bd4a`, Node 24.22.3, pnpm 9.0.0. The frozen-lockfile install passed. The shell and features resolve their locked published Jini dependencies. The sibling Jini checkout `0ab38e5f2` installed successfully with pnpm 10.33.2. Its recursive build failed in desktop-host. The workspace has no declared Jenzi build scripts.

| Workspace area | Build | tsc | tsrs | Root Vitest pass / fail / skip | Suite load errors |
| --- | --- | --- | --- | ---: | ---: |
| `jenzi` | No script | No config | No config | — | 0 |
| `@jenzi/shell` | No script | Fail (features/store-publishing/src/server/index.ts(79,41): error TS2345: Argument of type '{ requestId: string; plan: unknown; }' is not assignable to parameter of type '{ plan: Plan; requestId: string; }'.) | Fail (features/store-publishing/src/server/index.ts(79,41): error TS2345: Argument of type '{ requestId: string; plan: unknown; }' is not assignable to parameter of type '{ plan: Plan; requestId: string; }'.) | 138 / 1 / 0 | 0 |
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
| `@jenzi/preview` | No script | No config | No config | 110 / 0 / 0 | 0 |
| `@jenzi/secrets` | No script | No config | No config | 5 / 0 / 0 | 0 |
| `@jenzi/settings` | No script | No config | No config | — | 0 |
| `@jenzi/shipping` | No script | No config | No config | 12 / 0 / 0 | 0 |
| `@jenzi/sidebar-links` | No script | No config | No config | — | 0 |
| `@jenzi/skills` | No script | Pass | Pass | — | 0 |
| `@jenzi/store-publishing` | No script | No config | No config | — | 0 |
| `@jenzi/terminal` | No script | No config | No config | — | 0 |
| `@jenzi/trash` | No script | No config | No config | — | 0 |
| `@jenzi/voice-input` | No script | No config | No config | — | 0 |

Root Vitest total: 443 passed, 1 failed, 0 skipped, 0 suite load errors.

- `apps/shell/__tests__/expo-import-guard.test.ts` · move-feature accepts every import Expo supports lets a phone screen import every package in Expo's SDK list and their sub-paths · Error: Could not read Expo's bundledNativeModules.json. https://cdn.jsdelivr.net/npm/expo@58.1.1/bundledNativeModules.json: fetch failed; https://unpkg.com/expo@58.1.1/bundledNativeModules.json: fetch failed

### Baseline V8 coverage

The root test run used Vitest 2.1.9 with V8 coverage over shell and feature JS/TS source, including unimported files, under the native Vitest instrumentation rules. Node-native suites and the incomplete browser shard runs contribute no coverage to this table.

| Coverage area | Line % | Branch % | Function % |
| --- | ---: | ---: | ---: |
| All instrumented files | 17.61 | 73.39 | 49.53 |
| apps/shell | 7.84 | 67.35 | 34.01 |
| features/agent-plugins | 64.33 | 80.26 | 79.57 |
| features/ai-providers | 0.00 | 0.00 | 0.00 |
| features/app-backend | 0.00 | 8.33 | 8.33 |
| features/appearance | 0.00 | 15.38 | 15.38 |
| features/apps | 40.74 | 77.53 | 51.52 |
| features/chat | 13.37 | 83.88 | 41.03 |
| features/design | 24.55 | 61.84 | 46.84 |
| features/integrations | 5.58 | 27.27 | 41.67 |
| features/observability | 33.06 | 90.77 | 38.46 |
| features/plugins | 71.74 | 86.56 | 86.87 |
| features/preview | 36.27 | 76.48 | 53.65 |
| features/secrets | 49.02 | 84.24 | 76.92 |
| features/settings | 0.00 | 25.00 | 25.00 |
| features/shipping | 38.34 | 60.18 | 49.45 |
| features/sidebar-links | 0.00 | 50.00 | 50.00 |
| features/skills | 0.00 | 14.29 | 14.29 |
| features/store-publishing | 39.13 | 58.18 | 52.38 |
| features/terminal | 0.00 | 20.00 | 20.00 |
| features/trash | 0.00 | 20.00 | 20.00 |
| features/voice-input | 0.00 | 33.33 | 33.33 |

### 20 files with the most uncovered lines

- 1339 · `apps/shell/server/api.ts`
- 766 · `apps/shell/server/project-tools.ts`
- 666 · `features/chat/src/react/hooks.ts`
- 607 · `features/chat/src/server/agent.ts`
- 583 · `apps/shell/server/projects.ts`
- 406 · `features/design/src/react/hooks.ts`
- 390 · `apps/shell/e2e/desktop-walk.ci.mjs`
- 333 · `features/chat/src/react/index.tsx`
- 326 · `apps/shell/src/features/workspace/hooks.ts`
- 322 · `features/preview/src/server/linked.ts`
- 315 · `features/design/src/server/tools.ts`
- 287 · `apps/shell/desktop.mjs`
- 283 · `features/appearance/src/server/appearance.ts`
- 276 · `features/preview/src/server/expo-cache.ts`
- 269 · `features/appearance/src/react/hooks.ts`
- 264 · `apps/shell/server/turn-changes.ts`
- 262 · `features/chat/src/server/chat-history.ts`
- 253 · `apps/shell/server/project-tool-policy.ts`
- 242 · `features/preview/src/react/hooks.ts`
- 233 · `apps/shell/e2e/fixtures/claude.mjs`

The Expo CDN failure is environment-blocked. The first root run had 440 passes and four failures. All three timeouts passed on the repeat with the browser shards stopped. The representative baseline is 443 passed, 0 application failures, 0 skipped and 1 environment-blocked. The five Node-native files reported zero Vitest tests under the root command. They ran independently with Node alongside the CI tool checks, giving 20 passed, 0 failed and 0 skipped, including 9 tests from the five workspace files.

- Standalone plugins command · 0 passed, 0 failed assertions, 0 skipped; suite discovery failed with `No test files found`. The root command registered 43 passing tests for that package.
- Linked starter · locked install, code checks and core/web/mobile tsrs passed. The installed Expo 58.1.1 catalog matched the checked-in Expo catalog byte for byte. The separate contrast browser test was environment-blocked with pinned Chromium. The identical test passed on the final source with system Chromium. Native Electron and real Expo launch checks are reserved for CI under the overnight rules.
- Oxlint · 14 warnings and zero errors. Boundary check passed with 9 reviewed findings.

### Baseline CI harness and browser shard limits

The harness recorded 29 passed and 12 environment-blocked with the pinned Chromium unavailable (Cloud egress returned HTTP 403). The supported system Chromium 156 retry completed with 47 passed, 0 failed and 0 skipped, including six nested cases. The initial local shard attempts shared fixed ports and produced port collisions and interrupted fixture runs. Those results cannot distinguish application failures from setup failures. The shard plan contains 206 test files across four shards (106, 34, 32, 34), with two started in each shard. The hosted baseline workflow is queued.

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

## Phase B after fixes

The full after run used the same Vitest root and V8 instrumentation as Phase A. The final Preview package export change then passed the affected Expo guard suite and the boundary check.

| Check | Before | After |
| --- | --- | --- |
| Configured workspace builds | 0 declared | 0 declared |
| tsc | 5 passed, 1 failed | 6 passed, 0 failed |
| tsrs | 4 passed, 2 failed | 6 passed, 0 failed |
| Workspace test cases, counting the nine Node-native cases once | 452 passed, 0 application failures, 0 skipped, 1 Cloud-blocked | 453 passed, 0 failed, 0 skipped, 0 blocked |
| Standalone plugins tests | 0 discovered, test command failed | 43 passed across 7 files |
| V8 lines / branches / functions | 17.61% / 73.39% / 49.53% | 17.89% / 73.76% / 50.41% |
| CI tool-check unit tests | 11 passed | 11 passed |
| Eval harness, supported system Chromium | 47 passed, 0 failed, 0 skipped | 47 passed in the browser retry spanning the fixes |

| Workspace area | Build | tsc | tsrs | Root Vitest pass / fail / skip | Suite load errors |
| --- | --- | --- | --- | ---: | ---: |
| `jenzi` | No script | No config | No config | — | 0 |
| `@jenzi/shell` | No script | Pass | Pass | 142 / 0 / 0 | 0 |
| `@jenzi/agent-plugins` | No script | Pass | Pass | 73 / 0 / 0 | 0 |
| `@jenzi/ai-providers` | No script | No config | No config | — | 0 |
| `@jenzi/app-backend` | No script | Pass | Pass | — | 0 |
| `@jenzi/appearance` | No script | No config | No config | — | 0 |
| `@jenzi/apps` | No script | No config | No config | 15 / 0 / 0 | 0 |
| `@jenzi/chat` | No script | No config | No config | 36 / 0 / 0 | 0 |
| `@jenzi/design` | No script | No config | No config | 10 / 0 / 0 | 0 |
| `@jenzi/integrations` | No script | Pass | Pass | 1 / 0 / 0 | 0 |
| `@jenzi/observability` | No script | No config | No config | 3 / 0 / 0 | 0 |
| `@jenzi/plugins` | No script | Pass | Pass | 43 / 0 / 0 | 0 |
| `@jenzi/preview` | No script | No config | No config | 110 / 0 / 0 | 0 |
| `@jenzi/secrets` | No script | No config | No config | 5 / 0 / 0 | 0 |
| `@jenzi/settings` | No script | No config | No config | — | 0 |
| `@jenzi/shipping` | No script | No config | No config | 12 / 0 / 0 | 0 |
| `@jenzi/sidebar-links` | No script | No config | No config | — | 0 |
| `@jenzi/skills` | No script | Pass | Pass | — | 0 |
| `@jenzi/store-publishing` | No script | No config | No config | 3 / 0 / 0 | 0 |
| `@jenzi/terminal` | No script | No config | No config | — | 0 |
| `@jenzi/trash` | No script | No config | No config | — | 0 |
| `@jenzi/voice-input` | No script | No config | No config | — | 0 |

Root Vitest total: 453 passed, 0 failed, 0 skipped, 0 suite load errors.


| Coverage area | Line % | Branch % | Function % |
| --- | ---: | ---: | ---: |
| All instrumented files | 17.89 | 73.76 | 50.41 |
| apps/shell | 8.17 | 68.34 | 35.45 |
| features/agent-plugins | 64.33 | 80.26 | 79.57 |
| features/ai-providers | 0.00 | 0.00 | 0.00 |
| features/app-backend | 0.00 | 7.14 | 7.14 |
| features/appearance | 0.00 | 15.38 | 15.38 |
| features/apps | 40.74 | 77.78 | 51.52 |
| features/chat | 13.37 | 83.88 | 41.03 |
| features/design | 24.55 | 61.84 | 46.84 |
| features/integrations | 5.58 | 27.27 | 41.67 |
| features/observability | 33.06 | 90.77 | 38.46 |
| features/plugins | 71.74 | 86.56 | 86.87 |
| features/preview | 36.39 | 76.70 | 54.38 |
| features/secrets | 49.02 | 84.24 | 76.92 |
| features/settings | 0.00 | 25.00 | 25.00 |
| features/shipping | 38.34 | 60.18 | 49.45 |
| features/sidebar-links | 0.00 | 50.00 | 50.00 |
| features/skills | 0.00 | 14.29 | 14.29 |
| features/store-publishing | 50.00 | 70.24 | 78.26 |
| features/terminal | 0.00 | 20.00 | 20.00 |
| features/trash | 0.00 | 20.00 | 20.00 |
| features/voice-input | 0.00 | 33.33 | 33.33 |

### 20 files with the most uncovered lines

- 1339 · `apps/shell/server/api.ts`
- 766 · `apps/shell/server/project-tools.ts`
- 666 · `features/chat/src/react/hooks.ts`
- 607 · `features/chat/src/server/agent.ts`
- 583 · `apps/shell/server/projects.ts`
- 406 · `features/design/src/react/hooks.ts`
- 390 · `apps/shell/e2e/desktop-walk.ci.mjs`
- 333 · `features/chat/src/react/index.tsx`
- 326 · `apps/shell/src/features/workspace/hooks.ts`
- 322 · `features/preview/src/server/linked.ts`
- 315 · `features/design/src/server/tools.ts`
- 287 · `apps/shell/desktop.mjs`
- 283 · `features/appearance/src/server/appearance.ts`
- 276 · `features/preview/src/server/expo-cache.ts`
- 269 · `features/appearance/src/react/hooks.ts`
- 264 · `apps/shell/server/turn-changes.ts`
- 262 · `features/chat/src/server/chat-history.ts`
- 253 · `apps/shell/server/project-tool-policy.ts`
- 242 · `features/preview/src/react/hooks.ts`
- 233 · `apps/shell/e2e/fixtures/claude.mjs`


### Changes and fail → pass evidence

- `dcd07c86` · Store approval. The explicit approval result assertion failed with TS2322 because the inferred plan was unknown. The same check passed after specifying `prepareDisplayClaim<Plan>`, and both approval runtime cases passed.
- `39ed738c` · App backend. The package's tsrs reported TS2882 for `owner.css` and `records.css`. Exact declarations for both stylesheets resolved the errors. The only new source files are `owner.d.css.ts` and `records.d.css.ts`, declarations for Jenzi-owned assets. Jini source was searched with `rg -n 'CSS|\.d\.css\.ts|allowArbitraryExtensions' /workspace/Jini/packages -g 'tsconfig*.json' -g '*.d.ts'`.
- `c72f8ea8` · Plugins package. Its own test command previously returned `No test files found`. Running from the workspace root with the package path filter finds all 43 cases.
- `df197f91` and `0bee372c` · Expo import regression test. The original test failed before its assertions because both CDN fetches failed. Using the checked-in catalog through Preview's package export passed all three tests. The repository's boundary check reproduced the initial private import violation and passed with 9 reviewed findings after the export change.
- `2471d3b2` · Test discovery. Five files previously registered zero cases in the default root runner. The same nine cases now pass in Vitest with their original assertions and cleanup. No cases were added to or removed from the combined workspace total.
- Final oxlint had zero errors and 14 baseline warnings. The Jini placement check passed.

The synthetic store approval journey and the linked starter contrast test each passed with system Chromium. The local full four-shard browser sweep, tool evidence aggregation, and native desktop or Expo launch jobs remain unverified. Those checks require their GitHub Actions runners or the pinned browser. The after percentages cover the local root suite and do not incorporate the partial shard attempts.

### GitHub Actions

The last draft workflow, run 50549164787, skipped jobs under the draft gate. The ready workflow is tracked on PR #40.

On ready head `1ec5d026`, Jenzi CI run [50549260649](https://github.com/AINSEP/Jenzi/actions/runs/50549260649) was cancelled before any job step started. The companion run [50549260714](https://github.com/AINSEP/Jenzi/actions/runs/50549260714) skipped all jobs under the draft gate. Neither run produced application test results. This report update synchronizes the already-ready PR and requests a fresh CI run.

The ready-PR synchronization run [50549322690](https://github.com/AINSEP/Jenzi/actions/runs/50549322690), on report head `a7e357a5`, was queued with all six scheduled jobs awaiting runners when checked.

## Hosted shard 2 follow-up

Hosted [run 50549488699, job 155975132600](https://github.com/AINSEP/Jenzi/actions/runs/50549488699/job/155975132600) reported three failures in `test (2)`. The 453 passes above are the root Vitest result. The initial Cloud shard sweep stopped after fixture port collisions and interrupted browser runs. We did not rerun these three files individually before marking the PR ready, so the root count did not validate them.

The local follow-up used `development/ci/run-suite.mjs 2 4` with only the three reported files selected from the shard plan. The runner retained its fixture configuration, Node flags, file timeouts, existing linked-crash filter, tool evidence and trace check. Cloud used system Chromium with a shorter Unix socket directory. The first local export attempt reached Chromium's socket path limit, then the shorter path reproduced both hosted export diagnostics.

| File | Before pass / fail | After pass / fail | Evidence and root |
| --- | ---: | ---: | --- |
| `jini-agent-door.test.mjs` | 0 / 1 | 1 / 0 | `1575d705` · The coordinated Jini upgrade deliberately replaced the caret range with an exact runtime and peer set. The test now requires an exact 0.7 pin and verifies the installed version equals it. Export and peer assertions remain. |
| `observability-generated.test.mjs` | 0 / 1 | 1 / 0 | `f3b09bf2` · The generated manifest already followed the reviewed shell UI pin, which moved from the fixture's hardcoded 0.7.23 to 0.7.31. The offline Vite fixture also lacked an alias for `react/jsx-dev-runtime` in the exported scratch package. The test now verifies the manifest against the shell pin, resolves the development JSX entry, and still observes and recovers from the render error in both previews. The Vite resolution warning cleared. |
| `engineering-guidance.test.mjs` | 14 / 1 | 15 / 0 | `79862f6b` · The intended batched-delete policy moved `building without downloads` to offset 1,257, beyond the test's 1,200-character excerpt. The assertion now reads through the guide-pointer boundary and keeps its consent and guide checks. The linked missing-Expo-guides log occurs in the separate case that deliberately disables `expo-rn`. The normal linked, React and Expo turns loaded all required guides. |
| **Total** | **14 / 3** | **17 / 0** | No new suites, exclusions or skips. |

The after run exited 0 and produced 14 traced runs, 14 turns and 39 tool calls. The root Vitest count and coverage above were not rerun for this follow-up, which only changed E2E fixtures. No additional Jini package bug was found. The hosted rerun for the fix head was queued when checked.
