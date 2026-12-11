<<SUBAGENT_DISPATCH>> Codex Cloud task verify-web-mobile-both: verify Web / Mobile / Both slices 1, 2 and 2b. Do not change source files.

Repo AINSEP/Jenzi, branch jenzi/backlog-1210. The spec is ADS-memory/specs/web-mobile-both/spec.md (v0.2). The work sits between `git merge-base origin/main HEAD` and HEAD. Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run one test file at a time, never the whole suite.

CI on GitHub already runs the normal suite. Your job is what CI skips: anything that needs the real Expo SDK, plus a look at the screens. Known reds you can ignore: "member sees only their app's published records", "publish one record from the right app", and "publishes the approved static revision" (those features are on hold).

SETUP: `pnpm install --frozen-lockfile` at the root. Then, in examples/linked-task-list, run `npm ci --ignore-scripts --no-audit --no-fund`.

CHECKS, from apps/shell unless the step says otherwise. For each one, give pass or fail and the first failing assertion:
1. `node --experimental-test-module-mocks --test` on each file below, one at a time. These need the real SDK; set whatever env the file's skip guard asks for, and say what you set:
   - e2e/phone-qr.test.mjs
   - e2e/linked-demo.test.mjs
   - e2e/linked-preview-browser.test.mjs
   - e2e/linked-legacy-layout.test.mjs
   - e2e/linked-web-face.test.mjs
   - e2e/desktop-linked-compat.test.mjs
2. Then the slice tests, one at a time:
   - e2e/preview-phone-panel.test.mjs
   - e2e/app-source-layout.test.mjs
   - e2e/owner-build-status.test.mjs
   - e2e/preview-restart.test.mjs
   - e2e/show-the-result.test.mjs
3. In examples/linked-task-list/mobile: `npx expo export --platform android --platform ios --output-dir /workspace/phone-export`. Report the bundle sizes and any warnings that mention @expo/ui.
4. The core/ import ban: add a throwaway file under examples/linked-task-list/core/ (in a scratch copy under /workspace, not in the repo) that imports react-native. Confirm the Both preview refuses it, with a plain message.

LIVE: a scripted walk-through (Playwright, script under /workspace, not in the repo). Start the shell the way the e2e tests do, with the real SDK installed. Keep it light: at most 2 cold Expo opens per scenario.
- A new Web app: the preview shows the page; its files are under web/.
- A new Mobile app: the phone panel shows the QR by itself after "Bundle checked". Stop, then switch to the Code tab and back to Preview: the QR stays off until Show is clicked. Its files are under mobile/ and core/.
- A new Both app: the Web | Phone switch. The Web face renders even before the Expo SDK download is approved (the approval card shows above it).
- An old src/ app and an old packages/core Both app (reuse the e2e fixtures) still preview.
- Restart the shell with JENZI_PORT_RANGE=5410-5419 set explicitly. Metro takes 5418, not 5419.

SCREENSHOTS at 1440x950, JPEG quality 70:
- the Preview tab for each of the three new apps (Web, Mobile with the QR, Both on each face);
- the app list with the Web / Mobile / Both badges, using one ~40-character app name;
- the Both approval card above the working Web face.
Put them on 1–2 contact sheets (an HTML grid, screenshotted, each about 1600px wide, labelled tiles). Base64-encode each sheet into cloud-shots/sheet-1.b64 (and sheet-2.b64). These are the only files you may add.

Report: a table of check, result and counts. Then every failure, with whether it also fails at the merge-base (run that one file there to check). Then anything that looks visually wrong, naming the tile. End with a verdict: PASS or FIX-FIRST with a numbered list.
