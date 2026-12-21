# Rules for every Codex job (cloud copy; the local original is gitignored)

## Bugs need a reproducing test (owner, 2026-12-05)
For every bug you fix (AI behaviour, end-to-end, UI or server):
1. First write a test that reproduces it: an AI task test (give the in-app agent the task; assert on tool calls, approvals and final state, never on wording) or an E2E test.
2. Run it on the current code and show it fails for the right reason (quote the failure).
3. Then fix it. 4. Then show the same test passes. Put the fail→pass evidence in your report.
No reproducing test means the bug is not fixed: report it as open.

## Private lessons tracker
Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL). Include the symptom, evidence, root cause and layer, suggested fix, cross-app check, and any verification.

## Where tests run
Only in GitHub Actions or on the cloud machine, never on the owner's Mac. Run the specific test files you need while iterating, then let CI run the suite.

## Reuse before writing (owner, 2026-12-04 and 12-07)
1. Check Jini first (the Jini repo in this environment: CAPABILITIES.md, packages/*, and the installed node_modules/@jini-ai/* dist). Use published Jini packages, screens, hooks and adapters as they are.
2. Write your own code only for Jenzi-specific glue. For each new module, add a report line: "Jini has <pkg> / has no X, searched <paths>".
3. No shims, no lint suppressions, no weakened checks or assertions. Each bug-fix commit carries one `Root: …` line (5 Whys).
