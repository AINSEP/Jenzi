<<SUBAGENT_DISPATCH>> Codex Cloud task build-theming-p1: build phase 1 of ADS-memory/reports/plans/theming-adoption.md. Read its Coordinator decision first. Do only rows 1–3: shared/contract re-exports, theme-package helpers, and the /fallback swap.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

- First write the two named phase-1 cases in apps/shell/e2e, and run each red before changing any product code. If a case passes before the change, keep it as a guard, say so, and quote the run.
- Keep Jenzi's stricter rules wherever they differ from Jini's, including the 300 KB aggregate font cap, and its Jenzi IDs, defaults and fonts.
- Keep green: appearance.test.mjs, appearance-2.test.mjs, appearance-modal, topbar-color-mode, visual-polish, tool-parity and shell-typecheck.
- Don't touch features/appearance/src/server, the Appearance UI, the runtime, Vue starter files or sidebar files.

Write ADS-memory/reports/jenzi-theming-p1-build-report.md, 12 lines or fewer, including the source lines removed and added.
