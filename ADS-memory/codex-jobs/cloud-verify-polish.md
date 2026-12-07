<<SUBAGENT_DISPATCH>> Codex Cloud task verify-polish: verify the follow-up fixes on the two-tab nav branch. Do not change source files.

Repo AINSEP/Jenzi, branch jenzi/two-tab-nav. The work under test is the single tip commit; its parent HEAD~1 is the base. Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once, then prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time.

New since the last verified commit (924a1fb):
- The top-bar icons are right-aligned again; shell-nav asserts this.
- shell.open_page accepts plugins and integrations; shell-nav has two new steps.
- Four visual fixes, covered by the new e2e/visual-polish.test.mjs:
  - the assistant button no longer covers "Open terminal";
  - the selected tab has contrast in dark themes;
  - Mono checkboxes are grey;
  - the "Unavailable app" label is not clipped.
- Soon-row lookups in two-tab-nav use the accessible name "<label> Soon".

RED: in a scratch worktree under /workspace at HEAD~1, copy in ONLY e2e/visual-polish.test.mjs and e2e/shell-nav.test.mjs from HEAD, and run each from apps/shell with `node --experimental-test-module-mocks --test <file>`. Quote the first failure line of each failing test.

GREEN, on HEAD, from apps/shell, in order:
1. `pnpm exec tsc --noEmit -p .`
2. `git diff --check HEAD~1 HEAD`
3. e2e/visual-polish.test.mjs
4. e2e/shell-nav.test.mjs
5. e2e/two-tab-nav.test.mjs
6. e2e/settings-language.test.mjs
7. e2e/appearance.test.mjs
8. e2e/tool-parity.test.mjs
9. e2e/dock-parity.test.mjs: run it TWICE. Last time "Changing a workspace engine does not change another workspace's reloaded follow-up" timed out on HEAD but passed on its parent, so we need to know whether it's flaky. If it fails, also run it twice at HEAD~1.

For every failure, give the test name, the assertion text, and whether it fails at HEAD~1. Do not fix anything.

SCREENSHOTS: from a Playwright script under /workspace (not in the repo), seeded the way the e2e tests do, at 1440x950, JPEG quality 70:
- in Glide light, Glide dark and Mono dark: /workspace?app=<id> (app tab, terminal visible), /settings?tab=language, and /workspace?app=nope;
- at 390x844: the drawer open on an app page.

Put them on ONE contact sheet (an HTML grid page, screenshotted, about 1600px wide, JPEG quality 70) with labelled tiles. Base64-encode it into a text file and add it as cloud-shots/sheet-1.b64. That is the only file you may add.

Report: a table of command, result and pass/fail counts; the RED failures; and visual issues by tile. Check in particular: does the assistant button overlap "Open terminal"? Is the app name in the sidebar tab truncated? Are the top-bar icons at the right end of the bar?
