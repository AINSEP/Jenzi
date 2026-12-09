# Jenzi Preview runtime-error investigation

**Not a Batch C regression under the offline runner.** The existing case failed 2/2 on 009aeb8 and 2/2 on the current tree at the linked iframe's `New task` wait (baseline line 177, current line 193). No source or test files changed.
The repo-local `actionFixture` allows only the shell origin unless the case opts in to `previewListeners`. Both current traces saw the mounted linked iframe's separate document request to `127.0.0.1:5623` fail with `net::ERR_FAILED`, then the test timed out.
[Baseline 1](../.local-artifacts/preview-runtime-error/baseline-2.log) · [Baseline 2](../.local-artifacts/preview-runtime-error/baseline-3.log) · [Current 1](../.local-artifacts/preview-runtime-error/current-1.log) · [Current 2](../.local-artifacts/preview-runtime-error/current-2.log)

**Verification — 5/5 status cases passed** with a scratch-only preload supplying the existing `previewListeners: true` opt-in to that case. The same iframe returned HTTP 200 and the linked runtime-error assertion passed. The unmodified offline invocation remains red. [Status log](../.local-artifacts/preview-runtime-error/current-all-local.log)
- Run 15 passed both gates. [Rejected write](../.local-artifacts/preview-runtime-error/15-runtime-verify-status.log) · [Trash drain](../.local-artifacts/preview-runtime-error/15-runtime-verify-trash-drain.log)
- Run 18 passed both gates. [Storage](../.local-artifacts/preview-runtime-error/18-runtime-verify-storage.log) · [Trash drain](../.local-artifacts/preview-runtime-error/18-runtime-verify-trash-drain.log)
- Run 19 passed all three gates. [Phone QR](../.local-artifacts/preview-runtime-error/19-runtime-verify-phone.log) · [Board](../.local-artifacts/preview-runtime-error/19-runtime-verify-board.log) · [Trash drain](../.local-artifacts/preview-runtime-error/19-runtime-verify-trash-drain.log)
- Shell tsc passed. Boundaries CI passed at **55 reviewed findings**. [TypeScript](../.local-artifacts/preview-runtime-error/shell-tsc.log) · [Boundaries](../.local-artifacts/preview-runtime-error/boundaries-ci.log)

**No model credits.** `action-fixture.mjs` puts the scripted `e2e/fixtures/claude.mjs` first on the isolated PATH, selects `claude-sonnet-fixture`, and asserts its recorded MCP tool calls. `engine:"claude"` names the adapter. It is not a real Claude CLI invocation.

Baseline worktree removed. Its installed dependencies were linked. The setup attempt blocked by Vite's ancestor ADS-memory deny was excluded. The scratch preload scoped that deny to the nested checkout's own ADS-memory. No shared branch or index changes.
