<<SUBAGENT_DISPATCH>> Codex Cloud task verify-reply-reattach. This is an independent check of a finished build. Read only, apart from the report.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

- **What to check:** commits ecd20bf, 012ef6c, a10ad41 and a9edc7c, against the plan in ADS-memory/reports/plans/reply-reattach.md. Don't trust ADS-memory/reports/jenzi-reply-reattach-build-report.md: re-derive each claim.
- **Rerun once each,** one file at a time:
  - startup-timing
  - dock-parity
  - preview-repair
  - ai-providers
  - cross-page-evals
  - the engineering chat file
- **Hunt for these specifically:**
  - Can a duplicate start with the same replyId launch twice under a race (two concurrent requests)?
  - Can another operator, app or thread follow, stop or read status for a run that isn't theirs?
  - After a shell restart, does a stale run become interrupted, rather than relaunched or stuck as Running?
  - Does a reconnect replay window effects or confirmation tokens?
  - Is the SQLite migration safe on an existing chat-history DB that has no run_id column? Build an old-schema DB fixture.
  - Does the Stop button still stop a legacy-path reply?
- **Rank findings** High, Medium or Low with file:line and a repro.
- **Write** ADS-memory/reports/jenzi-verify-reply-reattach-report.md, 15 lines or fewer, and push only that file.
