<<SUBAGENT_DISPATCH>> Codex Cloud task verify-ui-round: verify the two-tab sidebar plus the owner's UI round. Do not change source files.

Repo AINSEP/Jenzi, branch jenzi/two-tab-nav. The work under test is the single tip commit; its parent HEAD~1 is the base. Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run one test file at a time, never the whole suite.

HOME FIX: in the last run, /home/agent was read-only, so tests failed with EROFS on mkdir ~/.jenzi-agent-<id>. For every node test command, run `mkdir -p /workspace/cloud-home` once, then prefix each command with `HOME=/workspace/cloud-home`. Say whether that cleared the EROFS failures.

What changed in the tip commit:
- the two-tab sidebar (Jenzi | app) with App admin "Soon" rows;
- an Add-ons group (Plugins, Integrations) with "Soon" rows and being-built pages;
- Settings uses a top tab bar (?tab=), not a side list;
- the top bar's icon group is centred on the back/forward row and tightened;
- the chat toggle is a sparkle icon;
- the "Pick an app" hint is removed.

RED: in a scratch worktree under /workspace at HEAD~1, copy in ONLY these files from HEAD and run each from apps/shell with `node --experimental-test-module-mocks --test <file>`: e2e/two-tab-nav.test.mjs, e2e/settings-language.test.mjs, e2e/shell-nav.test.mjs. The new tests should fail there. Quote the first failure line of each failing test.

GREEN, on HEAD, from apps/shell, in this order:
1. `pnpm exec tsc --noEmit -p .`
2. `git diff --check HEAD~1 HEAD`
3. e2e/two-tab-nav.test.mjs
4. e2e/settings-language.test.mjs
5. e2e/shell-nav.test.mjs
6. e2e/appearance.test.mjs
7. e2e/appearance-2.test.mjs
8. e2e/tool-parity.test.mjs
9. e2e/secrets.test.mjs
10. e2e/design-board-memory.test.mjs
11. e2e/dock-parity.test.mjs
12. e2e/linked-demo.test.mjs
13. e2e/trash.test.mjs

For every failure, give the test name and the assertion text. Also say whether it fails at HEAD~1 (run that one file there to check). Do not fix anything.

SCREENSHOTS: write a small Playwright script under /workspace (not in the repo). It starts the shell the way the e2e tests do, with seeded apps (reuse the e2e helpers). Shoot at 1440x950 as JPEG, quality 70.
- In Glide light, Glide dark and Mono dark:
  - / (Jenzi tab, showing the Add-ons group);
  - /plugins;
  - /settings?tab=language;
  - /settings?tab=interface (or whatever the User interface tab's id is);
  - /workspace?app=<id> (app tab);
  - the same page with the chat panel open via the sparkle button.
- At 390x844: the drawer open on an app page.

Put the shots on 3 contact sheets: an HTML grid page, screenshotted, each about 1600px wide, JPEG quality 70, with every tile labelled. Base64-encode each sheet into a text file and add the files to the diff as cloud-shots/sheet-1.b64, sheet-2.b64 and sheet-3.b64. These are the only files you may add.

Report:
- a table of command, result and pass/fail counts;
- the RED failures;
- anything that looks visually wrong in the sheets, naming the tile. Check in particular:
  - whether the top-bar icon group is centred on the back/forward row;
  - whether the settings tab underline is visible in dark themes;
  - whether the floating assistant button covers anything;
  - whether any label is cut off.
