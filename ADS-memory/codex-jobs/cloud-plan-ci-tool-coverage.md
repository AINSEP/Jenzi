<<SUBAGENT_DISPATCH>> Codex Cloud task plan-ci-tool-coverage. This is a plan plus a measurement only. Don't add a workflow or product code yet.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

**Owner order (12-08):** every app gets CI plus an every-tool coverage gate, so the AI provably controls everything.

1. **One GitHub Actions workflow on every PR and every push to main.** It runs Jenzi's gates (tsc, boundaries) and the full deterministic suite: unit, integration and fixture E2E. Leave out engine logins, owner accounts, AI evals and demo cases.
   - Keep minutes lean: concurrency with cancel-in-progress, timeout-minutes on every job, cached pnpm installs.
   - Use the fewest jobs that work, and shard E2E only if one job would go over ~20 min.
   - Merge the existing .github/workflows/boundaries.yml into it, or keep it, with a reason.
2. **Every-tool coverage gate:**
   - the inventory is the live tool catalog from an isolated fixture: registry plus MCP tools/list plus plugin and skill loaders, with unavailable rows listed separately;
   - the evidence is tool IDs from PASSING tests that assert an outcome or receipt (a mention or discovery doesn't count);
   - a new tool without a test fails the build;
   - exceptions are exact IDs with a todo, shrink-only against the PR base, and a stale exception fails;
   - the target is zero.

**References,** copied into this repo:
- ADS-memory/knowledge/tool-coverage-ref/guide.md
- om-gate.mjs, which you should copy rather than rewrite
- om-report.mjs, om-om-evidence.mjs, om-allowlist.json

Jenzi's audit already projects the catalog: see ADS-memory/reports/jenzi-ai-tool-coverage-gaps.md and the ai-tool-coverage E2E. Reuse that fixture.

**Do now:**
- **(a) Measure the real count.** Run the catalog fixture plus the passing tests' evidence once, and give tools proven / executable total, per scope and as a deduplicated union.
- **(b) List the deterministic test files** with their runtime in the cloud. Flag any that need a login, a vendor, or a real CLI, and so must be excluded.
- **(c) Write ADS-memory/reports/plans/ci-tool-coverage.md,** 40 lines or fewer, covering:
  - the workflow outline;
  - how per-test evidence is emitted (one small helper that tests call after an assertion passes);
  - where the catalog JSON comes from;
  - the bootstrap allowlist size;
  - estimated CI minutes per run;
  - the files and estimated lines;
  - an ordered list of the next 10 highest-value tools to cover.

Keep it lean: no new framework, no dashboards, a gate of 60 lines or fewer plus the copied OM gate. Push only the plan, plus any measurement artifacts under ADS-memory/.local-artifacts/.
