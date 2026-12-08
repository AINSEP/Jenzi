<<SUBAGENT_DISPATCH>> Codex Cloud task build-ci-tool-coverage. Build the APPROVED plan in ADS-memory/reports/plans/ci-tool-coverage.md.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

**Approved with these cuts:**
- One job unless the finished timing sweep measures more than 20 min. Shard only then, using the measured times, with no extra merge job beyond what the gate needs.
- No caching beyond the pnpm store plus Playwright browsers.
- Workflow ≤70 lines, adapter ≤60, OM gate copied verbatim.

**Steps:**
1. Finish the timing sweep: the 85 pending files. Update .local-artifacts/ci-tool-coverage/test-timings.md.
2. Add .github/workflows/ci.yml, replacing boundaries.yml. Jenzi links Jini via link:../../../Jini, so check out AINSEP/Jini at a pinned SHA with `token: ${{ secrets.JINI_READ_TOKEN }}`. If that secret is missing, the job fails early with a plain message naming it. Do not create the secret. The owner adds it.
3. Add the proveTool helper, then the catalog export, then the gate, then the allowlist (exact IDs with todos, bootstrap = the current uncovered set). Proof that the gate works:
   - adding a fake catalog tool fails the gate;
   - adding an allowlist ID fails it ("Allowlist grew");
   - an allowlisted ID that is now covered fails it ("stale").
   Each must be a test that goes red, then green.
4. Run the full workflow command list locally in the cloud twice, as CI would. Report the final proven/total per scope and the union.

Report in ADS-memory/reports/jenzi-ci-tool-coverage-build-report.md, 10 lines or fewer, including estimated minutes per run.

**Addendum (owner via tovu-86, 12-08):** AINSEP/Jini is PUBLIC. Use a plain actions/checkout of AINSEP/Jini at the pinned SHA, with NO token and NO JINI_READ_TOKEN. If something truly needs auth, stop and say exactly what and why. The ~6 min/run is approved.
