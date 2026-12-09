<<SUBAGENT_DISPATCH>> Codex Cloud task build-sidebar-reorder: build drag-to-reorder for the Jenzi sidebar, exactly as in ADS-memory/reports/plans/sidebar-reorder.md, including its Coordinator decision and the HOLD the owner lifted on 2026-12-08.

Repo AINSEP/Jenzi, branch jenzi/visible-shell, which must be at the tip. Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once, then prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time.

1. Add `@dnd-kit/core@^6.3.1`, `@dnd-kit/sortable@^10.0.0` and `@dnd-kit/utilities@^3.2.2` to apps/shell. These are the optional peers of the installed @jini-ai/ui 0.7.8. Keep exactly ONE react-dom, 19.2.4, matching react 19.2.4.
   - A plain `pnpm add` resolved react-dom 19.2.8 for other packages. Prevent that with a root pnpm override or equivalent, and check `pnpm why react-dom` shows only 19.2.4.
   - If the registry can't be reached, report that and stop.
2. Reuse Jini `createSidebarCustomization` and `@jini-ai/ui/sortable`. No home-made drag code. Keep all React state in the feature's hooks.ts, never inline in .tsx.
3. IRON RULE: write each of the four named cases first: keyboard pickup, restart persistence, reset, and registry commands. Run each red and quote the failure. Then implement and run each green twice.
4. GREEN, from apps/shell:
   - `pnpm exec tsc --noEmit -p .`
   - `pnpm -s jenzi:boundaries:ci` from the root: 9 findings, no allowance changes;
   - e2e/shell-nav, e2e/two-tab-nav and e2e/visual-polish.
   - For a failure, check whether it also fails at the base commit.

Write ADS-memory/reports/jenzi-sidebar-reorder-build-report.md, 12 lines or fewer, with the command, result and counts, the quoted reds, the package versions, and the `pnpm why react-dom` output. Do not commit secrets.
