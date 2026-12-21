# Overnight job B (12-18): two large Jini swaps
Rules: ADS-memory/codex-jobs/overnight-common-1218.md. Report: ADS-memory/reports/overnight-b-1218-report.md.
Source: ADS-memory/reports/jini-capabilities-check-1218.md section 1, rows 7 and 10, and ADS-memory/reports/jini-swaps-1218-report.md (what the last swap job did and its gaps). Verify each Jini export in the installed packages before using it. Delete the hand-rolled copy in the same commit as the swap.
1. Row 7: the apps/shell/server/api.ts router → the Jini router named in row 7. Keep every route, status code and auth check exactly as is. Split the work into several commits if it's big, one per route group, and keep each one buildable.
2. Row 10: chat runs → the Jini chat-runs entry named in row 10. Existing chat history and run rows must keep working. Afterwards, look at bug #35 (a message stuck on "Sending…" with no run, lost on reload). If the swap fixes it, add the failing-first test for it. If not, write where it hangs.
Don't touch local-access.ts, expo-phone-lan.ts, credentials.ts, workspace-approvals.ts or preview-errors.mjs (all waiting on Jini).

Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL).
