# Project tools layer split, 2026-12-19

Branch `jenzi/cloud-tools-split-1219`. Base `jenzi/real-ai-evals-1211`. [PR #30](https://github.com/AINSEP/Jenzi/pull/30).

| Item | Status | Lines in `project-tools.ts` |
| --- | --- | ---: |
| Catalog and schemas | Done in `3c5702c`. The existing guide test follows the catalog's source path. Catalog imports and exports were corrected in `6f9a9f5`. | 1,420 → 1,214 |
| Confirmation and authorization | Done in `6f9a9f5`. The registration and dispatch paths still enforce their existing checks. Review precedes dispatch, workspace checks use the active run, and an undo answer is consumed before asynchronous work. | 1,214 → 967 |
| Phone controller | Done in `0997ce5`. The controller receives the app, project and Expo services from the composition root. Session and window checks remain at the existing call sites. | 967 → 861 |
| Handler deferral | Done. `callFromAgent` matches the starting revision byte-for-byte and stays in `createProjectTools`. The byte FileChange work remains a prerequisite for splitting handlers. | 861 |

The catalog, policy and phone modules have 230, 311 and 127 lines respectively. The four production modules total 1,529 lines.

## Verification

- Shell-only `tsrs -p tsconfig.json --noEmit` initially found two catalog integration errors. The policy commit fixes both. The policy and phone revisions passed the shell-only check.
- Scoped Oxlint initially flagged the same two catalog integration issues. The policy and phone revisions passed with zero warnings or errors.
- The shell unit and E2E suites have 635 explicit `it(` and `test(` declarations before and after. Generated cases use the same registration code. The suite count was checked statically. Jenzi CI executes the suites.
- The branch synced with the base before each unit push. PR #27 was still open when the phone unit was pushed.

## Jini reuse

- Catalog. The installed `@jini-ai/core` export `./contracts/capabilities` supplies the capability contract, and `@jini-ai/agent-runtime` supplies model ID validation. The moved catalog contains Jenzi tool and workspace definitions.
- Policy. The installed `@jini-ai/diagnostics` export `./server-logs/tool-registrations` supplies server-log registrations and `@jini-ai/ui` export `./mcp-ui/surfaces` supplies the confirmation surface and TTL. The moved policy binds those APIs to Jenzi's workspace and undo rules.
- Phone. The installed `@jini-ai/vibecoding` package manifest and Jenzi's existing preview slice were checked. The controller continues to use that slice for Expo staging, runtime control and sharing. Its window and revision binding is Jenzi-specific.
- The Cloud workspace has no sibling Jini checkout. The installed packages supplied the available dependency surface.
