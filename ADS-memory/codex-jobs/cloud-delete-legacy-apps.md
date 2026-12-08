<<SUBAGENT_DISPATCH>> Codex Cloud task delete-legacy-apps. The OWNER APPROVED this directly (12-08): delete the pre-rename leftover apps in ONE commit.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

**Delete:**
- apps/admin
- apps/desktop
- apps/server
- apps/vibecoding

The live app is apps/shell (its own server/, desktop.mjs, src/) plus features/*. It does not depend on any of the four. The audit is in ADS-memory/.local-artifacts/code-practice/admin-audit.md.

1. **Inventory first,** read-only. List every reference to the four outside them: root package.json scripts (dev runs @jenzi/server; desktop:legacy), pnpm-lock importers, vitest.config.ts (the @/ alias), tsconfig*, .github/workflows/ci.yml shard/test lists, development/scripts/boundaries.mjs scope plus its baseline, the CI tool-coverage timing/exclusion lists, README, NOTICE, apps/shell/e2e/show-the-result.test.mjs, and apps/shell/server/guides/.../app-memory.json.
   - If anything in apps/shell or features imports code or assets from the four, STOP and report it instead of deleting.
2. **Delete and repoint:**
   - Point root `dev` at the live shell's normal start (the same thing the owner runs), and drop desktop:legacy.
   - Regenerate the lockfile with the pinned pnpm.
   - Remove the dead alias and stale CI, boundary and docs entries.
   - Boundary allowances may only shrink.
   - In NOTICE, keep the attribution for anything Tovu-derived that still ships.
   - Fix the two shell mentions only if they break; batch A (task 6b187c68) is editing apps/shell and features in parallel, so keep shell edits minimal and rebase before pushing.
3. **Proof, twice:**
   - frozen install;
   - shell tsc;
   - boundaries:ci;
   - the CI workflow's command list for its shards (the 11 legacy reds should be gone, with no new reds);
   - a boot smoke of `pnpm dev` and of the shell browser start on test ports.
   - Never touch ports 5410–5419 or CDP 9420.

Report in ADS-memory/reports/jenzi-delete-legacy-apps-report.md, 8 lines or fewer: files and lines removed, references fixed, red counts before and after.
