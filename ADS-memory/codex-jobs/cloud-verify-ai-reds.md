<<SUBAGENT_DISPATCH>> Codex Cloud task verify-ai-reds. This is an independent check of two finished fixes. Read only, apart from your report.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

- **What to check:** the commits 4009601, 53666ca and e9a88ed (MCP list_agents route, Ship receipt) and 4e88681, 11901a8 and dfcd8bb (native inventory streaming, Settings model picker). Their builders' reports are ADS-memory/reports/jenzi-fix-ai-reds-a-report.md and -b-report.md. Don't trust them: re-derive each claim from the diff and the tests.
- **Rerun each test file once,** one at a time:
  - ai-tool-coverage
  - cross-page-evals
  - startup-timing
  - ai-providers
  - settings
  - dock-parity
  - mcp-bridge

  Skip any that don't exist. Compare any red against the base 623f03d to see whether it already failed there.
- **Hunt for these specifically:**
  - Does the new GET /api/agents route leak install paths, env or secrets? Does it work without the bearer token, or from another origin?
  - Can a Ship receipt reach a window other than the one that started the push?
  - Can inventory streaming leave a stuck row, or a cache poisoned after an abort?
  - Did the Local CLI model picker (not in the brief) change saved settings in a way that isn't backward compatible?
- **Rank findings** High, Medium or Low with file:line and a repro.
- **Write** ADS-memory/reports/jenzi-verify-ai-reds-report.md, 15 lines or fewer, and push only that file.
