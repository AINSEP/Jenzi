# Common rules for the 12-18 overnight Codex jobs (owner via jini-e6)
- Repo /Users/la/Programming/Jenzi, branch `jenzi/real-ai-evals-1211`. `git pull --ff-only` first. No worktrees, no PRs, never force-push.
- **NEVER run tsc, `npx tsc`, any typecheck script, `pnpm -r build`, turbo build, or a build that calls tsc. A hook blocks them.** Only `pnpm exec tsrs -p tsconfig.json --noEmit` inside ONE package dir, and scoped `pnpm exec oxlint`.
- **Run no tests at all locally** (no vitest, node --test, evals). Write the tests; CI runs them after the push.
- Follow ADS-memory/codex-jobs/RULES-every-job.md. Complexity at most 10 per function. React state lives in the feature's hooks.ts. Reuse Jini first (/Users/la/Programming/Jini/CAPABILITIES.md, installed node_modules/.pnpm/@jini-ai+*). Never write in /Users/la/Programming/Jini.
- One commit per item. Stage only your files (`git add <files>`), never `git add -A`; never checkout/restore/stash a file you didn't change. Don't commit qa3-kuinetic-card.png. Trailer: `Co-Authored-By: Codex gpt-6.2-sol <noreply@openai.com>`. Push after every 3 commits and at the end.
- No structural or folder-placement changes (they wait for the three-model debate). No new secrets. Don't start Expo, Metro, simulators or the desktop app. Never print env values.
- If a Jini piece doesn't fit, stop on that item and write the exact gap (package, export, what Jenzi needs) in the report. No shims or lint suppressions.
- Report: write the named report under ADS-memory/reports/, giving each item: done (sha), stale (where), stopped (exact gap), or not reached. Include tsrs/oxlint results. Commit it last and push.
