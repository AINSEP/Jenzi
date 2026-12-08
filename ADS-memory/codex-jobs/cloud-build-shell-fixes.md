# Codex Cloud BUILD: small shell fixes (Jenzi apps/shell)

First write a short plan at the top of your final answer (5–10 lines), then build. Reuse rule: use Jini (`@jini-ai/admin` Sidebar, AdminShell) and Tovu's admin CSS patterns. Never write a home-made replacement.

IRON RULE: for each fix, write the e2e/unit test that FAILS first. Run it and quote the failure. Then fix it, then run the same test and show it passes. Run single test files only, never whole suites.

## Fixes
1. **Remove the "Agent chat" row from the sidebar.** It sits under Dashboard in the Jenzi tab (owner, 2026-12-07).
   - The `agent-chat` panel's `nav:` entry is in `apps/shell/src/app/Shell.tsx`, around line 198.
   - Keep the `/agent-chat` route, the top-bar chat toggle and the Dashboard's "Agent chat" card. Only the sidebar row goes.
   - Update the e2e tests that click the sidebar row: two-tab-nav.test.mjs, appearance-modal.test.mjs, plus any others you find with `rg "'Agent chat'" apps/shell/e2e`. Point them at the top-bar toggle instead. Don't weaken what they assert.
   - Remove the now-dead `renderItem` branch for `agent-chat` and the 'Agent chat' i18n entry, but only if nothing else uses them.
2. **Stop the sidebar app tab truncating app names.** It shows "Chore B…" at desktop width (1280px), while the phone drawer fits. Find the cause in apps/shell/src/styles (shell.css / sidebar CSS). Let the name wrap or use the full width the way Tovu's sidebar does. Test it with a Playwright check at 1280px that the full name is visible.
3. **dock-parity.test.mjs flake.** About one random `page.waitForRequest` 10s timeout per run. It happens on the follow-up after reload/reopen, in the "workspace-engine isolation" and "native-resume" cases. Find the race: likely the request fires before the wait is armed, or the wait arms after a reload. Fix the TEST's ordering (arm the wait before the action, e.g. Promise.all), or fix the product if it's a real bug. Prove it by running that file 5 times in a row with 0 failures.

## Report
- your plan;
- the RED→GREEN quotes for each fix;
- the files changed;
- the final pass table: two-tab-nav, appearance-modal, shell-nav, dock-parity ×5, plus any test you edited.
Do not touch features/, Jini or Tovu.
