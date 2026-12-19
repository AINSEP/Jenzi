# Jenzi Jini 0.7.31 swaps · S3

Branch `jenzi/cloud-swaps-s3-1219`, against `jenzi/cloud-jini-bump-0730-1219`. [PR #35](https://github.com/AINSEP/Jenzi/pull/35).

| Item | Disposition | Added | Deleted |
| --- | --- | ---: | ---: |
| B1 | Stopped on the window binding gap below | 0 | 0 |
| B4 | Stopped on the Canvas behavior gap below | 0 | 0 |
| B5 | Done in `b1550434` | 46 | 33 |
| B6 | Done in `55a63edf` | 64 | 53 |
| B7 | Done in `4467f286` | 41 | 38 |
| B9 | Withdrawn by the job specification | 0 | 0 |

B5 uses the operator overload of `@jini-ai/admin/agent-plugins` `createAgentPluginsController`. The React hook disposes it with its refresh subscription. The Jenzi view still accepts local paths and ZIP uploads and uses Jenzi's linked-plugin error copy.

B6 uses `@jini-ai/agent-plugins/lifecycle/yauzl` `createYauzlAgentPluginArchiveReader` with yauzl 3.4.0. Preflight and installation share the validated index over Jini's defensive archive copy. The manifest expansion cap is 128,000 bytes, the filename cap is 4,096 bytes, and the existing 512,000-byte input limit stays in effect. JSZip remains a development dependency for existing ZIP fixtures.

B7 uses `@jini-ai/daemon/store/agent-sessions` `createFencedAgentSessionStore` over the existing locked durable JSON. Legacy completed rows can resume only if their key exactly matches the recognized tuple, including the Codex namespace where required.

## Jini gaps

- **B1 · `@jini-ai/daemon@0.7.31`, `createWindowExchangeDelivery` from `surface-exchanges`.** The shipped adapter accepts a host-verified `OwnerSurface` and relies on `isActive` both on delivery and response. Jenzi's existing owner-session and same-origin admission at `apps/shell/server/api.ts` does not attest that the body-supplied window ID belongs to the request's active window or app. The watcher set in `workspace-approvals.ts` currently tracks subscriptions and cannot authenticate the caller. Adoption needs a trusted request-to-window/app binding from the shell, or a Jini entry point that verifies a host-issued surface proof across watch, offer and respond. This item made no changes.
- **B4 · `@jini-ai/canvas@0.7.31`, `bindCanvasDesignCommands`.** The published duplicate mutation uses a ` copy` suffix, revision 0, and unscaled frame width plus 32 for placement. Jenzi's `features/design/src/server/tools.ts` uses a truncated title plus ` (copy)`, revision 1, and scaled width plus 48. The shipped update also skips identical patches, whereas Jenzi increments their screen revision. The command binding needs a host policy for these behaviors before this swap can preserve the existing contract.

## Verification

- Agent Plugins `tsrs` passed for B5 and B6. Scoped `oxlint` passed for the changed files.
- Chat server `tsrs` passed using a scratch configuration because chat has no package `tsconfig.json`. A broader chat-source attempt hit React and CSS declaration resolution errors. Scoped `oxlint` exited successfully with two warnings on unchanged lines in `agent.ts`.
- Static inventory was 220 tracked `.test.*` and `.spec.*` files before and after. No test files changed, so the test-definition delta is zero. The runtime count and outcomes are delegated to CI.
- The dispatch limits local check execution to `tsrs` and `oxlint`, so the separate Jini-first script was left for CI. No swapped file appeared in `development/ci/jini-first-baseline.json`.
- The sibling Jini checkout was absent. Published declarations and implementations were inspected in the installed packages, including `daemon/dist/{surface-exchanges.d.ts,window-exchange-delivery.js,store/agent-sessions/fenced.d.ts}`, `canvas/dist/design-commands.{d.ts,js}`, `admin/dist/agent-plugins/controllers/{agent-plugins,operator}.controller.d.ts`, and `agent-plugins/dist/lifecycle/{yauzl-archive-reader.d.ts,archive-admission.js}`. No new non-glue source files.
