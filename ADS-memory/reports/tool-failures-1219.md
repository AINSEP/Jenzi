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
