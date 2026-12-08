<<SUBAGENT_DISPATCH>> Codex Cloud task plan-code-practice. Produce a PLAN plus read-only measurements. Change no product code. Delete nothing.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

**Owner order (12-08), bring Jenzi to the house code practices:**
1. **Remove apps/admin** (~132k lines, a pre-rename copy of Tovu admin that nothing imports).
   - Before anything is deleted, audit for anything there that is the ONLY copy of something the live app needs: assets, CSS tokens, i18n strings, schemas, migrations, scripts, tests, docs, workspace or tsconfig/vitest references, and package.json or pnpm-workspace entries.
   - List each one with its path and the live consumer, and say what to move where. Everything else is recoverable from git history.
2. **Static-analysis CI gate** (not tests), as a shrink-only ratchet against the base:
   - Tovu's ESLint function-shape rules: lines per function 50 warn / 80 error; cyclomatic complexity 10; cognitive complexity 10 (SonarJS); depth 3.
   - Args rule: required values in a first object, optional values in a second object, `fn(required, optional = {})`.
   - References: ADS-memory/knowledge/code-practice-ref/ (Tovu eslint.config.mjs, sonarjs policy, complexity-drift script, template section).
   - Reuse them; don't invent a new ratchet. It goes into the CI workflow being built by task build-ci-tool-coverage, as one more step.
3. **Refactor toward 0:**
   - roughly 139 functions over 50 lines;
   - roughly 334 functions with 2+ positional params (in 128 files);
   - the big files: apps/shell/server/api.ts 1065, project-tools.ts 770, apps/server/src/sandbox-routes.ts 678, security.ts 672, features/chat/src/server/agent.ts 541, features/chat/src/react/hooks.ts 512;
   - the 9 .tsx files with useState/useEffect outside hooks.ts;
   - the 17 re-export-only shells (e.g. apps/shell/composition/*-contract.ts, server/composition/slices/*).
   - Much of Jenzi is unfinished, so refactor what exists and don't polish half-built features. Behaviour must not change.

**Do now:**
- **(a)** Run the real ESLint rules once, read-only, and give exact counts per rule, per app and per feature (these replace my rough regex counts).
- **(b)** Do the apps/admin only-copy audit.
- **(c)** Write ADS-memory/reports/plans/code-practice.md, 45 lines or fewer, covering:
  - the gate config and where its baseline lives;
  - batching into the FEWEST Codex tasks that don't touch the same files (so they can run in parallel), each with its file list, estimated lines and test proof;
  - the delete commit;
  - risks.
- Proof for each refactor batch: tsc, boundaries, and the existing E2E/unit files that cover the touched code, green twice. No new test framework.
- Push only the plan plus any measurement artifacts under ADS-memory/.local-artifacts/code-practice/.
