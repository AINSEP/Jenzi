<<SUBAGENT_DISPATCH>> Codex Cloud task fix-verify-lows. Fix the two Low findings in ADS-memory/reports/jenzi-verify-ai-reds-report.md.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

1. **apps/shell/src/composition/slices/shipping.hooks.ts:18:** a single 503 from the receipt subscription schedules zero retries, so the receipt can be missed until the page remounts.
   - First add a red case to cross-page-evals: return one 503, then expect the receipt.
   - Fix it with bounded retry and backoff, using Jini's existing helper if there is one (cite Jini/CAPABILITIES.md). Don't retry after unmount.
2. **apps/shell/e2e/ai-providers.test.mjs:37,108:** the owner-picked BYOK case times out locating the AI agent tab on head, but passed on base 623f03d.
   - Find out what changed in 4e88681..dfcd8bb (tab label, lazy render or route), quoting the failure.
   - If it's a product regression, fix the product; if it's a stale locator, fix the test. Then run the whole file twice.

Run cross-page-evals and ai-providers twice each. Report in ADS-memory/reports/jenzi-fix-verify-lows-report.md, 8 lines or fewer.
