<<SUBAGENT_DISPATCH>> Codex Cloud task verify-appearance-modal: verify only, do not change source files.

Repo AINSEP/Jenzi, branch jenzi/visible-shell (tip 7ecc7d8). Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run single test files only, never the whole suite.

1. From apps/shell: `pnpm exec tsc --noEmit -p .`, then `git diff --check 4d789e1 HEAD`.
2. Red: in a scratch worktree under /workspace at 4d789e1, copy in ONLY apps/shell/e2e/appearance-modal.test.mjs from HEAD and run `node --experimental-test-module-mocks --test e2e/appearance-modal.test.mjs` from apps/shell. Expect it to fail. Quote the first failure lines.
3. Green: on HEAD, run the same test file, then `e2e/appearance-2.test.mjs` and `e2e/appearance.test.mjs`, one at a time.
4. Report a table of command, result, and pass/fail counts. For each failure, give the test name and the assertion text. If something fails, say whether it is caused by the modal change (src/features/appearance) or exists before it. Do not fix anything.
