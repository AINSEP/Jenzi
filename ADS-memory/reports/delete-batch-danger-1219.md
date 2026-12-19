# Delete batch approval and danger

Branch `jenzi/cloud-delete-batch-1219`, [draft PR #27](https://github.com/AINSEP/Jenzi/pull/27), targeting `jenzi/real-ai-evals-1211`.

| Brief item | Status |
| --- | --- |
| 1. Regression coverage | One-card path list, pre-approval state, denial, expiry, large-batch and config warnings, and a small batch of files created in the same turn are covered in `7be3900` and `604345f`. Stopped on the split-call case pending the Jini turn-level hook below. Red and green runs are unverified. |
| 2. Product | Guidance and tool metadata direct the assistant to gather all paths into one call. The existing approval card and successful tool result carry the same server-derived warning in `604345f`. Stopped on merging distinct serial calls and intercepting native commands pending the Jini hooks below. |
| 3. Jini reuse | Done. Consulted AINSEP/Jini's `CAPABILITIES.md` through the read-only GitHub API and the installed declarations for the pinned Jini packages. Reused Jenzi's Jini-backed tool and confirmation path. |
| 4. Report | Done in this commit. |

The approved typed operation keeps the existing 48-path cap and build-gated revision check. Warnings use the active turn journal for authorship and Undo availability, the file names for package/config/lock files, and the path count for large batches. Undo targets the pre-turn state, so a disposable file created and deleted in the same turn has no pre-turn content to restore. The tool rejects paths outside the current app and paths missing from its editable snapshot. A shell-style request in chat is directed to the same typed tool. The current chat launch policy disables native shell and native writes.

## Verification

- Shell-only `corepack pnpm exec tsrs -p tsconfig.json --noEmit` exited 0.
- Shell-only `corepack pnpm exec oxlint -c ../../.oxlintrc.json` on the changed source and E2E file exited 0.
- The affected E2E file contains 3 test cases before and 4 after, counting the two parameterized cases separately. No local tests ran. The draft workflow skipped its jobs, so neither the original failure nor the changed behavior was observed in CI. The requested ready and merge steps remain pending completion of the split-call and native-tool requirements.

## Jini gaps

- `@jini-ai/agent-runtime/providers/tool-turn` and the native MCP bridge need a turn-scoped proposal hook that collects serial deletion intents before effects and supplies the complete validated path set to one approval. `@jini-ai/core`'s `createBatchApprovalHandler` reviews items supplied in one invocation. The provider executor and delegated bridge receive one invocation at a time.
- `@jini-ai/agent-runtime/native-tool-policy` needs an enforceable pre-execution hook that blocks native deletions and supplies their resolved paths to the host's existing typed approval flow. `resolveNativeToolPolicy` plans capabilities, and native tool receipts can arrive after execution. `@jini-ai/core/native-approval-memory` stores grants.
