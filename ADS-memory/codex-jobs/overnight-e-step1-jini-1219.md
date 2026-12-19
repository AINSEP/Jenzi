# Overnight job E (12-19): step 1 — every remaining swap to @jini-ai
Owner work order (via jini-98): step 1 is "refactor so the app uses Jini: swap every hand-rolled copy for the @jini-ai entry point, and report whatever Jini is missing". This is ordinary dependency adoption in a TypeScript web/desktop app.
Rules: ADS-memory/codex-jobs/overnight-common-1218.md. Report: ADS-memory/reports/overnight-e-1219-report.md.

Before starting, wait for PR #16 (job B: api.ts router and chat-run swaps) to merge or close (`gh pr view 16`), then base on the latest jenzi/real-ai-evals-1211. Do not redo job B's rows (api.ts router, chat runs).

## Part 1: the job C list
Do every item in ADS-memory/codex-jobs/overnight-c-adopt-jini-1218.md (typed error ids, tool-catalog cache, parentTrace, ui browser tracing, plugin-skill alwaysLoaded, the agent-plugins pin, models from agent-runtime detection). The Jini repo is not in this environment: use the installed and published @jini-ai packages (npm view, the package's exports, .d.ts, README and CHANGELOG) as the source of truth.

## Part 2: re-check every earlier "Stopped" and every open row
Sources: ADS-memory/reports/jini-swaps-1218-report.md (rows marked Stopped), ADS-memory/reports/hand-rolled-vs-jini-1217.md, ADS-memory/reports/jini-copies-audit-1216.md, ADS-memory/reports/jini-capabilities-check-1218.md.
For each row not yet swapped: check the newest published @jini-ai version. If it now fits, swap and delete Jenzi's copy in the same commit. If it still doesn't fit, keep Jenzi's code and write the gap.

## Report
One table: row, result (Done sha / Still a gap / Not published), and for each gap the exact Jini export, its signature, and what Jenzi needs. End with a section "Jini gaps for jini-98" listing only the gaps, one line each.
