<<SUBAGENT_DISPATCH>> Codex Cloud task verify-two-tab-nav: verify the two-tab sidebar. Do not change source files.

Repo AINSEP/Jenzi, branch jenzi/two-tab-nav (the nav work is the single tip commit; its parent HEAD~1 is the base). Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run one test file at a time, never the whole suite.

The tests and expected failures are listed in the commit's ADS-memory report if present. Otherwise use this list.

RED: in a scratch worktree under /workspace at HEAD~1 (the parent commit), copy in ONLY apps/shell/e2e/two-tab-nav.test.mjs from HEAD and run it from apps/shell with `node --experimental-test-module-mocks --test e2e/two-tab-nav.test.mjs`. All 5 tests should fail: the first four time out waiting for the "Sidebar sections" tablist, the "This app isn't available" heading, or the "Switch app" combobox; test 5 fails with "not on one row". Quote the first failure line of each test.

GREEN, on HEAD, from apps/shell, in this order:
1. `pnpm exec tsc --noEmit -p .`
2. `git diff --check HEAD~1 HEAD`
3. e2e/two-tab-nav.test.mjs (5 tests)
4. e2e/tool-parity.test.mjs
5. e2e/shell-nav.test.mjs
6. e2e/secrets.test.mjs
7. e2e/appearance-2.test.mjs
8. e2e/appearance.test.mjs
9. e2e/design-board-memory.test.mjs
10. e2e/dock-parity.test.mjs
11. e2e/linked-demo.test.mjs
12. e2e/settings-language.test.mjs and e2e/trash.test.mjs

For every failure, give the test name, the assertion text, and whether it also fails at HEAD~1 (run that one test file there to check). Do not fix anything.

SCREENSHOTS: write a small Playwright script under /workspace (not in the repo) that starts the shell the way the e2e tests do, with seeded apps (reuse the e2e helpers). Use one ~40-character app name. Shoot at 1440x950 as JPEG, quality 70:
- Glide light, Glide dark, Mono dark and Classic light. For each: the Jenzi tab on /, the app tab on /workspace?app=<id>, /workspace with no app, and /workspace?app=nope.
- The compact footer row in Glide light and Mono dark: closed, open with its checkbox list, and the sidebar collapsed to the icon rail.
- 390x844: the drawer open on an app page.
Put them on 3 contact sheets (an HTML grid page, screenshotted, each about 1600px wide, JPEG quality 70), with each tile labelled. Base64-encode each sheet into a text file and add the files to the diff as cloud-shots/sheet-1.b64, sheet-2.b64 and sheet-3.b64 (new files, nothing else in the diff). These are the only files you may add.

Report: a table of command, result and pass/fail counts; the red failures; a list of anything that looks visually wrong in the sheets (overlap, cut-off text, misaligned footer, contrast). Be specific about which tile.
