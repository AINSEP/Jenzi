# Step 3: CI-gate numbers (measure only, 2026-12-19)
Read overnight-common-1218.md first. You run in Codex Cloud, so heavy tools are allowed HERE (not on the owner's Mac): coverage, eslint, the complexity gate, tsc.
Goal: numbers, not fixes. Change no source, config, threshold or test.
Measure, per package where the tool allows:
1. Coverage (lines and branches) for every package with tests: the repo's own coverage scripts/config.
2. Complexity: the repo's own gate (`pnpm check:complexity` or what package.json names), counts of violations.
3. Lint: oxlint and eslint error/warning counts.
4. Types: tsc error count per package.
5. Dead code (knip or ts-prune if present; else `npx knip` read-only), duplication (jscpd), file size (files over the repo's size limit, else >400 lines), security (`pnpm audit --prod`), and any other gate in .github/workflows or package.json scripts (why-comments, guards).
Write `ADS-memory/reports/ci-gates-1219.md`: one table `gate | current | threshold | worst 5 offenders`, then the exact commands used and any gate that could not run and why. Draft PR into jenzi/real-ai-evals-1211, `gh pr ready` when done, merge once green.
