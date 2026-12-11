# Cloud Codex job: measure Jenzi's test coverage (step 1 of the owner's 12-11 coverage drive)

Start with: `git fetch origin jenzi/coverage-1211 && git checkout -B jenzi/coverage-1211 FETCH_HEAD`.
Work and push only on `jenzi/coverage-1211`. Never push to `jenzi/backlog-1210` (another task is building there).

## Goal
Measure, do not improve. This job changes no source file and no test. It adds a coverage run to CI and reports the numbers.

## What to build
1. `.github/workflows/coverage.yml`: triggered by `push` to `jenzi/coverage-**` and `workflow_dispatch`. Copy the setup steps of `.github/workflows/ci.yml` exactly (same checkouts, Node version, `development/ci/setup.sh`), then run the same suite as `development/ci/run-suite.mjs` (all shards, in one job or a matrix) with coverage collected.
   - The suite mixes vitest files, `node --test` files and e2e files that spawn the Jenzi server as a child process. Use V8 coverage so child processes count: set `NODE_V8_COVERAGE=<dir>` for the whole run, then build the report with `c8 report` (or `@vitest/coverage-v8` for the vitest part, merged). Add only dev dependencies that are needed, pinned.
   - Count source under `apps/`, `features/`, `packages/` (TypeScript and .mjs that ship). Do not count tests, `node_modules`, `examples/`, `ADS-memory/`, `AI-Dev-Shop/`, generated or vendored files. List the exact include and exclude globs in the report.
   - Upload the report (json-summary, lcov, text) as an artifact.
2. `development/ci/coverage-summary.mjs`: reads the json-summary and prints, per package/workspace and in total: statements, branches, functions, lines %; the test count (tests, not files, from the vitest and node:test reporters); every file under 100% with its uncovered line and branch count, worst first.
3. Also list existing debt as found, without changing it: every `istanbul ignore`, `c8 ignore`, `v8 ignore` comment, every coverage `exclude` entry and every threshold in the repo.

## Rules
- Tests run only in GitHub Actions or this cloud machine. Iterate until the coverage workflow is green on `jenzi/coverage-1211`.
- Test-integrity rules (owner, from AI Dev Shop test-design / testable-design-patterns / adversarial-test-design and Jini honest-testing): never add ignore comments, widen exclude, lower thresholds, or skip or `.only` tests; never weaken an assertion; never delete a branch, field or capability to dodge a test; never mock the unit under test (mock only at real boundaries: network, clock, filesystem, AI provider); every new test must fail if the behaviour it names breaks; report the test count before and after and explain any drop per test; an honest 99.7% with each gap explained beats a hollow 100%.
- If a test fails only because of coverage instrumentation, fix the instrumentation, not the test, and say so.

## Report back (final message)
Totals (statements/branches/functions/lines), test count, the 10 worst files with uncovered counts, the ignore/exclude/threshold debt list, the workflow run URL, and the commit SHAs. Save the full report as `ADS-memory/reports/coverage-baseline-2026-12-11.md` in the same branch.
