# Adopt the Jini 0.7.30 changes that shipped: #159, #160, #183
Read overnight-common-1218.md first. Banned test moves apply in full. On the Mac only tsrs + scoped oxlint; in Cloud you may run gates.
Branch: start jenzi/cloud-jini-0730-swaps-1219 FROM origin/jenzi/cloud-jini-bump-0730-1219 (PR #32, which has the 0.7.29/0.7.30 bump). Open a DRAFT PR into jenzi/real-ai-evals-1211 and mark it ready when done; say in the body that it stacks on #32.
Shipped in 0.7.30 (jini-98): Jini PR #159 opaque-origin, #160 log sink, #183. NOT shipped: #158 launchChild, #162. Do not touch those.
1. #159: replace Jenzi's own origin checks in apps/shell/server/local-access.ts (skipped on 12-18 in ADS-memory/reports/jini-swaps-1218-report.md:24) with the published Jini export. Keep every Jenzi refusal case and message the tests assert.
2. #160 and #183: read the Jini PRs (gh pr view 160/183 -R AINSEP/Jini) to find what they export. Swap each Jenzi copy of the same logic. Find it by grep, and give file:line in the report.
Skip any file that open PRs #27–#31 change (project-tools*.ts, agent-guidance.ts, projects.ts, turn-changes.ts, delegated-diagnostics.ts, dependencies.ts, run-app-tests.ts, app-code-checks.ts, app-task-stage.ts) and list it as "deferred: overlaps #n".
Delete the replaced Jenzi code. Do not leave both copies.
Report: ADS-memory/reports/jini-0730-swaps-1219.md: each swap done/deferred, lines removed, and test counts before and after.
