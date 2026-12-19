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

## The cloud part (owner decision 12-18): Codex Cloud tasks, nothing on the Mac
The owner decided: real AI tests run as Codex Cloud tasks under the owner's own ChatGPT profile, in the existing Codex Cloud environment "Jenzi". No API key or CI secret, and nothing runs on the Mac. Each cloud task runs about 15 cases in one session; a cheaper Codex model is fine. Don't launch anything.
7. Write `ADS-memory/codex-jobs/cloud-eval-setup.sh`: the setup script for that environment. It installs Node 24 and the pinned pnpm, runs a frozen install of Jenzi from npm (Jenzi no longer uses `link:` deps on the Jini repo; check package.json), and installs Playwright Chromium with its system dependencies. It must work on Codex Cloud's Linux image, which has internet during setup only. Then a check that Jenzi starts headless on Linux and answers its health URL.
8. Write `ADS-memory/codex-jobs/cloud-eval-suite-prompt.md`: the task prompt. It starts with `git fetch origin jenzi/real-ai-evals-1211 && git checkout -B eval-run FETCH_HEAD`, runs the suite in headless mode, commits the suite report to a branch `eval/run-<date>`, pushes it, and never edits app code.
9. **The model in the cloud is decided (jini-e6 12-18): Jini's `external-driver` agent runtime.** The Codex Cloud agent is the model: it pulls each turn with the `jini-driver` CLI and replies with text or tool calls, which run through Jenzi's normal tool and approval path. It is opt-in, test-only, loopback-only and needs a per-run token. Astra is building it on Jini's feat/external-driver-runtime, for the next @jini-ai release. The suite runner selects runtime `external-driver` when `JINI_EXTERNAL_DRIVER=1`. If the published package doesn't have it yet, wire the selection behind that flag with a clear "external-driver runtime not installed" error, and note it in the report. Don't build an agent-door variant, don't add a free-model key, and don't hand-roll the runtime. The task prompt (step 8) tells the cloud agent to set JINI_EXTERNAL_DRIVER=1 and answer turns with `jini-driver`.
10. List the cases that can't run in the cloud: phone-only cases needing a real handset (JENZI_EVAL_HANDSETS), the iOS simulator, a LAN, or Expo Go. Mark them "Mac or phone-QA only" in the suite file and the report.

## Report
Write ADS-memory/reports/evals-one-session-1218-report.md: what changed (shas), the dry-run plan output for the suite, tsrs/oxlint results, and the cloud requirements list (minus the model question, which is settled). Commit it and push.
