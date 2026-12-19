# Codex job: run 15-30 eval cases in one session (12-18)

Owner rule, relayed by jini-e6: AI and stress tests run 15 to 30 cases one after another in the same Jenzi window or session, instead of a fresh session per case. Reset app state between cases, but don't relaunch the agent or the browser. Cases stay multi-turn and cross-tool.

Repo: /Users/la/Programming/Jenzi. Stay on branch `jenzi/real-ai-evals-1211`. No worktrees, no PRs, never force-push. Other Codex jobs may have pushed; `git pull --ff-only` first.

## Hard rules
- **NEVER run tsc, `npx tsc`, any `typecheck` script, or any build that calls tsc.** Use only `pnpm exec tsrs -p tsconfig.json --noEmit` in ONE package directory and scoped `pnpm exec oxlint`.
- **Never run evals/run.mjs for real or any test file locally**: no paid turns, no vitest, no node --test. `--dry-run` planning is allowed. CI runs the selftests.
- Also follow ADS-memory/codex-jobs/RULES-every-job.md. Complexity at most 10 per function. Stage only your files; one commit per step; trailer `Co-Authored-By: Codex gpt-6.2-sol <noreply@openai.com>`. Push at the end.

## What to change
Read evals/README.md, evals/run.mjs and evals/lib/run-suite.mjs first. Today each case starts a disposable Jenzi profile with its own port range and its own Chromium.
1. A suite mode: `node evals/run.mjs --suite <file listing 15-30 cases>` starts ONE Jenzi profile and ONE browser, runs the cases in order, and resets between them. The reset clears the case's apps, chats, approvals and preview/phone sessions through Jenzi's own API or UI. Never delete the whole profile, and never relaunch the agent or browser.
2. Before each case, check the reset: no apps, no open runs, no pending approvals. If the check fails, mark the case failed with the leftover state, reset again, and go on. One bad case must not stop the suite.
3. Keep the per-case report, plus one suite summary: passed, failed, time and turns per case.
4. Add a checked-in suite file with the existing scenarios and stress-test tasks, about 15 cases (see ADS-memory/reports/ for the 12-17 stress-test plan, "12 multi-turn tool-finding tasks"), each multi-turn and cross-tool.
5. A selftest (no paid calls) that fakes three cases and proves one profile and one browser are used, and that a leftover state is caught by the reset check. CI runs it; add it to the CI job that already runs the evals selftests.
6. Document it in evals/README.md: the one-session rule, the reset, and the suite command.

## The cloud part: report, don't decide
The owner rule says these run in the cloud. Today the runner is Mac-only on purpose: real turns use the owner's local CLI logins (Codex ChatGPT login, Claude, agy), and there's no paid-model secret in CI (owner 12-11). Do NOT add secrets or a paid CI job. In the report, list exactly what a cloud run would need: which login or API key per engine, the runner OS, headed vs headless, and cost per suite run. Then stop there.

## Report
Write ADS-memory/reports/evals-one-session-1218-report.md: what changed (shas), the dry-run plan output for the suite, tsrs/oxlint results, and the cloud requirements list. Commit it and push.
