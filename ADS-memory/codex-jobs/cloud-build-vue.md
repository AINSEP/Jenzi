<<SUBAGENT_DISPATCH>> Codex Cloud task build-vue: build the Vue starter exactly as in ADS-memory/reports/plans/vue-angular-starters.md. Vue only; Angular stays cut. The owner approved bundling the Vue runtime on 2026-12-08.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

- Bundle the unmodified MIT vue@3.5.43 browser runtime (vue.global.prod.js or the plan's named file) and its LICENSE as a host-owned asset. Fetch it from the npm registry tarball for exactly 3.5.43, check its integrity against the registry, and record the sha256 and byte size. Never resolve a sibling path at runtime, and use no CDN.
- Write both named Vue cases first; run them red, then green twice. Rerun the New App / starter picker suites and preview-status green.
- Do not touch the sidebar, appearance or theming files; other tasks own them.

Write ADS-memory/reports/jenzi-vue-starter-build-report.md, 12 lines or fewer.
