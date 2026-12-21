<<SUBAGENT_DISPATCH>> Codex Cloud task build-ai-suites: build the three AI test suites in ADS-memory/reports/plans/ai-test-suites.md, as approved. Read its Coordinator decision.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once, then prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. Use no real AI providers.

Gates:
- `pnpm -C apps/shell exec tsc --noEmit`;
- `pnpm -s jenzi:boundaries:ci`: 9 findings, no allowance changes.

Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

## Writing and running the cases
IRON RULE: write each named case first and run it red, quoting the failure. Then fix it and run it green twice. If a case exposes a real product gap, leave it red and list it in the report; never weaken it to make it pass.

## Bug entries
Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL). Include the symptom and date, prompt or flow, observed failure, structural root cause and layer, generic fix, status, and Jenzi verification or applicability. Keep startup timing numbers in ADS-memory/reports/jenzi-startup-timing.md.

## Other apps’ open bugs
Use the cross-app checklist provided by the Coordinator. Record each Jenzi result in the PR body with its evidence or reason it does not apply.

## Cross-app regression checks
Add timing or red→green cases for each of these:
1. Settings read and save with about 30 enabled fake add-ons. Look for serial per-add-on state reads and whole-package walks. OM took 17–51 s; it now takes 20 ms.
2. Starting a chat returns a run id fast. After a client timeout, the client reattaches to the same run and never resends the prompt.
3. Cold-profile inventory shows each item as it becomes ready. An interrupted scan retries, and Rescan works without a reload. This is the "Checking your AI tools…" hang.
4. Toggling an add-on updates the open page AND the next turn's tool list, with no restart.
5. Assertions judge what the user actually sees; a table fallback is not a chart.

Do not edit sidebar, Vue or theming files.

## Report
ADS-memory/reports/jenzi-ai-suites-build-report.md, 15 lines or fewer.
