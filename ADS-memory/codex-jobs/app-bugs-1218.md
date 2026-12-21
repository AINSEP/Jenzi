# Codex job: fix Jenzi's app-owned bugs, worst first (12-18 night)

The owner ordered this through the Jini session jini-e6. Repo: /Users/la/Programming/Jenzi. Stay on the current branch `jenzi/real-ai-evals-1211`. No worktrees, no PRs, never force-push.

## Hard rules
- **NEVER run tsc, `npx tsc`, any `typecheck` script, `pnpm -r build`, turbo build, or a package build that calls tsc. A hook blocks them.** Check types only with `pnpm exec tsrs -p tsconfig.json --noEmit` inside ONE package directory. Lint only with `pnpm exec oxlint` scoped to the changed files. CI runs tsc, builds and tests.
- **Do NOT run vitest, node --test or any test file locally. No tests at all on this Mac.** Write the tests; CI runs them after the push.
- Also follow ADS-memory/codex-jobs/RULES-every-job.md.
- **Iron rule: each fix commit carries a test that fails without the fix** (unit, e2e or AI-task test, whichever reproduces the bug). Then the fix in the same commit.
- **5 Whys:** each fix commit message has one `Root: …` line naming the structural root and layer (app/Jini/template). "The model erred" is never a root.
- Cyclomatic complexity at most 10 per function. Keep React state in the feature's hooks.ts, never inline in .tsx. Reuse Jini first: check /Users/la/Programming/Jini/CAPABILITIES.md and installed node_modules/.pnpm/@jini-ai+* before writing a helper.
- **One commit per bug.** Stage only that bug's files (`git add <files>`), never `git add -A`. Never `git checkout`/`git restore`/`git stash` a file you did not change; other sessions share this checkout. Don't commit qa3-kuinetic-card.png.
- End each commit message with: `Co-Authored-By: Codex gpt-6.2-sol <noreply@openai.com>`
- Push (no force) after every 3 commits and at the end, so CI tests in batches.
- **Re-check every entry against the current code first.** Some are stale. If it's already fixed, write "stale: fixed by <sha or file:line>" in the report and move on.
- **Stop on an item and go to the next one** if the fix needs: a Jini change (write the exact gap: package, export, what Jenzi needs), an owner decision, a structural or folder-placement change (held for the three-model debate), or new code in the Jini repo. Never write code in /Users/la/Programming/Jini. No shims, no lint suppressions, no home-made security layers.
- Never print secrets or env values. Don't start Expo, Metro, simulators or the desktop app.

## Rule from jini-e6 (12-18): fix only code Jenzi keeps
Before fixing an item, check whether its code is listed in ADS-memory/reports/jini-extraction-specs-1218.md (items 1-8 and "Jini gaps found during swaps") or in ADS-memory/reports/jini-capabilities-check-1218.md section 1 (swaps still to do, including row 7 api.ts router and row 10 chat runs), or in the Do NOT touch list. If so, don't fix it: write "retest after swap: <which spec or swap item>" in the report and go on. For example: turn-changes.ts, reverse-changes.ts, android-driver.ts, phone-usb.ts, preview-errors.mjs, design assets.ts image parsing, credentials.ts, the store-publishing approval, the apps trash registry, local-access.ts and workspace-approvals.ts. For #35: if the hang is in the chat-runs code that the row-10 swap replaces, mark it "retest after swap" too.

## Source
Use the numbered issue checklist and evidence supplied by the Coordinator. Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL).

## Do, in this order
1. **#36** Metro rejects the inspector socket: send `Origin: http://127.0.0.1:<metroPort>` in features/preview/src/server/phone-inspector.ts, back off instead of retry-flooding, add phone runtime errors to preview_status. Test: a recorded or fake Metro handshake that rejects a missing Origin.
2. **#1** Two copies of worklets/reanimated: packages Expo Go ships (bundledNativeModules) resolve only from the shared SDK copy (expo-phone.ts:84 metro config); add_package doesn't install them into app deps.
3. **#21** expo-build-properties (a config plugin) gets into the app bundle: keep config-plugin packages out of resolution. Test: stage a probe app and assert no config-plugin module in the resolved set.
4. **#35** A chat message stuck on "Sending…" with no run, lost on reload. First find where it hangs. If the cause is in @jini-ai/chat, STOP and report it as a Jini gap. If it's Jenzi: a send starts a run or shows an error with Retry, and an unsent draft survives a reload.
5. **#2** A unique Expo slug per app, instead of every app using "jenzi-expo-app".
6. **#3** The phone scaffold must merge into the app's own app.json/package.json/index.js, not overwrite plugins, permissions, scheme or icons (expo-phone.ts:63-73).
7. **#33** Closing the phone panel or leaving the page really stops the Expo server, or the panel shows it running with a Stop button.
8. **#6** Linked (Both) apps must get the Expo Go packages.
9. **#7** The "Download Expo for Phone?" card says Update when it's updating an older copy.
10. **#24** Add a "Restart and clear cache" phone button next to Reload.
11. **#12** remove_package, update_package and list_packages tools (with the existing approval card for the download ones).
12. **#15** Tools to start the phone preview and restart it with a cleared Metro cache.
13. **#27** Find why the assistant thinks images can't reach the phone (the guidance or a tool result). Fix the text or the sync so binary assets go through as files.
14. **#32** Check that Download ZIP, GitHub push and EAS builds include the packages in workspace/<app>/deps. Fix whichever path drops them.
15. **#25** A readable, unique app slug in URLs (`?app=pass-around`, `-2` on a clash), fixed when the app is renamed; the old id URLs keep working.
16. **#10** One approval card for several packages, with a checkbox per package.
17. **#4 and #5** Recheck Stillwave's unresponsive buttons and 1-of-4 tracks after #1. Fix only if the cause is clear from code; otherwise write what you found.
18. **#13 and #14**, as far as time allows: web preview screenshot and click tools, and a phone screenshot tool. #14 needs #34's in-app capture; skip it if that's too big and say so.

## Do NOT touch
- #22, #23 and #31 (approvals and permission wording): a separate gpt-6.3-astra job does those after this one.
- #8, #11, #16, #17, #19, #20, #26, #29, #37: waiting on Jini, the owner, CI or the debate.
- local-access.ts, expo-phone-lan.ts raw spawn, credentials.ts vault, workspace-approvals.ts, preview-errors.mjs: waiting on Jini PRs.

## Report
Write ADS-memory/reports/app-bugs-1218-report.md. For each item: fixed (sha), stale (where), stopped (exact gap or which decision), or not reached. Include tsrs/oxlint results per package touched and the final pushed sha. Commit the report last and push.
