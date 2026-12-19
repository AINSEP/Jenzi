# Verify the merged switch to Jini, then fix (owner order 12-19 via jini-98)
Read ADS-memory/codex-jobs/overnight-common-1218.md first and follow it.
Base: origin/jenzi/real-ai-evals-1211, which now holds #32 (Jini 0.7.32 bump), #35, #36 and #37. These were merged with --admin and without green CI, so expect breakage.
Branch: jenzi/cloud-verify-fix-1219. Open a draft PR into jenzi/real-ai-evals-1211 and mark it ready when done. The PR body carries `Jini check: ...`.

## Phase A: numbers (do this first and push the report before fixing anything)
You are in Codex Cloud, not the owner's Mac, so here you MAY run pnpm install, the build, the typecheck (tsc) for every package, every package test suite and the root/CI suites, with coverage.
Write ADS-memory/reports/verify-1219.md with:
- build and typecheck: pass/fail per package, with the first error lines;
- tests: passed / failed / skipped / environment-blocked per package or area, and every failing test with a one-line error;
- coverage: line, branch and function % per package or area, plus the 20 biggest uncovered files.
Push the report.

## Phase B: fix
- Fix every Jenzi-side red: build, typecheck, then tests. Commit per fix, with a `Root:` line (5 Whys result plus layer).
- Honest testing: no skips, excludes, threshold changes, ignore comments, softened assertions (toBe→toBeDefined), deleted tests or branches, or mocks of the unit under test. A bug fix comes with a test that fails before it and passes after.
- Jini rule: generic code lives in Jini. If a red's root is in an @jini-ai package, don't patch around it. List it in the report's "JINI BUGS" section as one line each: package@version, test or file, error.
- Push after each fix unit. Before the final push, `git pull --no-rebase origin jenzi/real-ai-evals-1211`.
- Append "after" numbers (same table) to the report, then read the PR's GitHub Actions result and record it.
- Do not merge.
