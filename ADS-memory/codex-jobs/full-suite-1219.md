# Full test suite in the cloud, then fix failures (owner via jini-98, 12-19)

Read ADS-memory/codex-jobs/overnight-common-1218.md first and follow it, including the Jini-first gate and the `Jini check:` PR line.

Start AFTER PR #32 (0.7.31 bump) and the swap PRs #34/#35/#36 are merged into jenzi/real-ai-evals-1211.
Branch jenzi/cloud-full-suite-1219 from origin/jenzi/real-ai-evals-1211. Open a DRAFT PR into it; mark it ready when done. Do not merge it.

1. In this cloud sandbox, run every workspace package's test suite (each package's own `test` script, one package at a time) plus the root CI suite command from .github/workflows/ci.yml. Record per package: tests run, passed, failed, skipped.
2. List every failure with its exact error text (first 20 lines) in ADS-memory/reports/full-suite-1219.md, grouped by package.
3. Fix the failures in product code (or in a test only if the test is provably wrong against the spec; say why). Honest-testing rules: no skips, no .only, no excludes, no threshold changes, no softened assertions (toBe→toBeDefined etc.), no deleted tests or branches, no mocking the unit under test.
4. A failure whose root is a Jini package goes in a "Jini reds" section as one line: package@version, test, error. Do not patch around it in Jenzi.
5. Rerun the affected suites and report test counts before and after.
Rule: never run tsc/eslint locally on the owner's Mac; in this cloud sandbox use tsrs + scoped oxlint for type and lint checks; full tsc runs in CI.
