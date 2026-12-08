<<SUBAGENT_DISPATCH>> Codex Cloud task suite-sweep: run a full E2E health sweep of apps/shell, then fix the stale tests. A local run was killed partway (machine load). Its partial findings are in ADS-memory/reports/jenzi-suite-sweep-report.md; start from those.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

Run every apps/shell/e2e/*.test.mjs, one file at a time. Skip a file only if it needs real providers, real network, a real SDK download or native code, and say which. Classify each red case:
- **stale test/fixture:** the product changed on purpose. Cite the commit, then fix the test.
- **real bug:** the red case is the failing test. Fix it at the source if it's under about 60 lines, then run it green twice and rerun its file.
- **flaky:** run it 3 times and record the rate. Never add sleeps.
- **too big:** write a plan at ADS-memory/reports/plans/sweep-<name>.md. app-backend members and shipping pages already have plans; leave those.

Stop after about 10 fixes. Do not edit sidebar-reorder, Vue or theming files, or e2e/fixtures/action-fixture.mjs and fixtures/claude.mjs; those belong to other tasks.

For every real bug that another app could have, append an entry to the shared inbox: copy the format at the top of Tovu docs/bug-inbox.md, with the heading `### [Jenzi] symptom (date)`. You can't reach that file from the cloud, so write the entries to ADS-memory/reports/bug-inbox-drafts.md and the Coordinator will copy them over.

Overwrite ADS-memory/reports/jenzi-suite-sweep-report.md, 15 lines or fewer: totals, then one line per red and what was done.
