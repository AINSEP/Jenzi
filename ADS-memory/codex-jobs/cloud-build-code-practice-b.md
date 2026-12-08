<<SUBAGENT_DISPATCH>> Codex Cloud task build-code-practice-b. Build batch **B** (legacy daemon, desktop, vibecoding: the 44 B-legacy paths in files.tsv). Start with apps/server/src/{sandbox-routes,security}.ts. Do NOT touch apps/desktop/scripts/dev-desktop.mjs or the admin proxy: removing those belongs to the later apps/admin delete task.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

The plan is APPROVED: ADS-memory/reports/plans/code-practice.md §3, together with its proof-matrix.md and measurements.md. Review cuts:
- **What not to touch:**
  - Touch no shared snapshot, CI, eslint config, root package.json or lockfile. The gate task G adds those later and seeds its baseline from whatever has landed.
  - Don't touch apps/admin.
  - Another task runs batch A in parallel on disjoint files, so stay strictly inside your paths, plus new local helper files.
- **The rules:**
  - Functions ≤50 lines.
  - Cyclomatic and cognitive complexity ≤10.
  - Depth ≤3.
  - Arguments as `fn(required, optional = {})`. Keep host- or library-mandated callback signatures as they are.
- **Refactor what exists only.** Don't polish unfinished features, change no behaviour, and build no new abstractions beyond small local helpers. For state/effects that live in .tsx files, move them into a sibling hooks.ts. Collapse pure re-export shells only where nothing needs the binding.
- **Proof:** record green per seam before you edit. After each sub-batch, run shell tsc, boundaries (the same 9 findings) and the matrix's affected E2E/unit files, green twice, one file per process. If you hit a bug, write a failing test first, then make it pass twice. Rebase before each push and never force-push.

Report in ADS-memory/reports/jenzi-code-practice-b-report.md, 10 lines or fewer, with before and after counts per rule for your scope, using the measurement command from measurements.md.
