# Desktop npm discovery for workspace tools

The live chat report recorded 10 errors in 10 test calls and 10 in 18 package calls. It contains no tool error messages. The four CI regressions exercise one shared failure mode that can affect both tools. Attribution of the historical errors remains open.

## workspace.run_tests

Implemented in e024b0e. The delegated agent creates a new Expo or React app, saves a test, and calls the tool with the published empty input. The owner sees the saved test before approval. The regression requires a passed outcome, the test's execution marker, and an invocation of npm from the user toolchain prefix.

1. The tool can fail to run the reviewed suite if the desktop launch cannot find npm.
2. The runner invokes npm directly in the temporary copy (`apps/shell/server/run-app-tests.ts`).
3. The old runner constructed PATH from the application executable directory and inherited PATH.
4. A graphical launch can omit the user's Node installation, and the application executable directory need not contain that installation. Even when its fallback npm works, it bypasses the configured user toolchain in the regression.
5. Jenzi's isolated runner did not use Jini's discovery of user toolchain locations.

Root (app layer) — The app runner carried the desktop PATH assumption into the approved npm subprocess.

## workspace.add_package

Implemented in 0b7cacf. The delegated agent creates a new Expo or React app and sends the catalog's batch example with a range and an omitted version. The registry fixture serves both packages. The regression verifies no registry access before approval, then checks the receipt, exact installed versions, and the npm invocation.

1. The tool can fail after approval with npm unavailable.
2. The dependency installer calls npm to resolve and install the selected registry packages (`apps/shell/server/dependencies.ts`).
3. The old installer gave it only the host's inherited PATH.
4. Access to the agent CLI does not establish that a separately spawned npm is on that desktop PATH.
5. Jenzi's package runner did not augment PATH from its existing Jini platform dependency.

Root (app layer) — The dependency installer treated the desktop's inherited PATH as the complete Node toolchain.

## Verification

- Shell `tsrs -p tsconfig.json --noEmit` passed. Scoped oxlint passed for the seven changed shell files.
- Changed E2E suites contain 8 tests before and 12 after. The test review suite grew from 3 to 5 and package management from 5 to 7. Existing tests and assertions were retained.
- The regressions were written before the product fixes. No tests were run locally. A standalone red CI run was skipped under the draft PR rule. Green verification is against the final PR head.

## Jini gaps

None for this failure mode. The installed `@jini-ai/platform@0.7.12` exports `wellKnownUserToolchainBins` from `@jini-ai/platform/toolchain`. Both callers reuse it and keep the child environment allowlist.

## PR #29 CI follow-up

Done in `b943675`. In run `50522424152`, shard `test (1)` failed both Expo and React reviewed-test cases during fixture setup with `command -v npm` exiting 127.

1. Both cases stopped before approval because `npmOutsidePath` called `recordNpm` to prepare the real npm wrapper.
2. The lookup inherited the active test process PATH, so `/bin/sh` could not find npm. In this environment the shell returns 127 with no output for a missing `command -v` lookup.
3. Each case first calls `actionFixture` with `sandbox: true`. That case's `sandboxShell` replaces PATH with the discovery bin, `/usr/bin`, and `/bin`. The discovery bin contains Node but no npm. The later desktop-only PATH is applied in the approval callback and had not been set when setup failed.
4. The shard's Node 24 setup succeeded and puts its Node distribution, which includes npm, on the runner PATH. The per-file runner removes only `/opt/codex/bin`. An earlier test's desktop PATH is also ruled out by the `npmOutsidePath` finally block and the action fixture's teardown, which restores the runner environment.
5. The test fixture used the same mutable PATH for locating the runner tool and for simulating desktop application discovery, even though these lookups have different requirements.

Root (Jenzi test fixture layer) — The real npm lookup inherited the active shell sandbox's PATH. The fixture now captures the runner PATH at module load and passes it only to the host lookup. The approval callback still applies the isolated desktop PATH, and the assertions still require the reviewed test's marker and a recorded npm invocation from the user toolchain.

Shell `tsrs -p tsconfig.json --noEmit` and oxlint on `e2e/package-registry-fixture.mjs` both exited 0. Test count is unchanged at 5 in the reviewed-test suite and 12 across the two suites covered by this report. No local tests ran.
