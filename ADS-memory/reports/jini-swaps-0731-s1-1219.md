# Jenzi S1 swaps for Jini 0.7.31

Branch `jenzi/cloud-swaps-s1-1219`, based on `jenzi/cloud-jini-bump-0730-1219`. [Draft PR #34](https://github.com/AINSEP/Jenzi/pull/34)

| Item | Status | Lines added | Lines deleted |
| --- | --- | ---: | ---: |
| S1(a) Preview package lock | Done, `a60c8706` | 13 | 44 |
| S1(b) Engine liveness | Done, `f2268d57` | 37 | 42 |
| S1(c) C1 request bodies | Stopped, see Jini gaps | 0 | 0 |
| S1(d) C2 Android subprocesses | Done, `130bbadd` | 16 | 12 |

- S1(a) calls `@jini-ai/devops/checks/package-lock` `verifyPackageLock` for the retained and newly generated npm trees. Jenzi still verifies installed direct pins and presents the approved-registry refusal. The shipped verifier requires npm lockfile v2 or v3 and corroborated legacy bundle entries.
- S1(b) calls `@jini-ai/platform/process` `listProcessUsage`. The watcher keeps its process-tree CPU sum, Windows fallback, and interval lifecycle. The tests feed fixture stdout through Jini’s command port and retain their assertions. The obsolete baseline rows for S1(a) and S1(b) were removed.
- S1(d) calls `@jini-ai/platform/shell` `execFileBytes` from the wireless and USB execution boundaries with their existing timeouts, byte caps, and explicit environments. `android-phone.ts` already delegates to the wireless driver and `phone-logs.ts` formats existing diagnostics. Neither owns a subprocess collector.

## Jini gaps

- C1, `@jini-ai/http-kit@0.7.31/node-bridge` `readBoundedBytes`. Its local source owns and destroys the stream on overflow. Jenzi’s public `assets.add` is covered by an existing regression test that submits a `PassThrough` and requires overflow to settle before EOF with `upload.destroyed === false` (`features/design/__tests__/image-add.test.ts:57`). The Jini HTTP source preserves the socket but requires an `IncomingMessage`, including its HTTP metadata and completion state. The swap needs a caller-owned readable mode with non-destructive refusal, or authorization to migrate the regression fixture to an actual HTTP upload while keeping a separate owned-local disposal check. The current job allows test edits only for imports of deleted helpers. C1 was stopped as a unit.

## Verification

- The required Jini-first comparison against `origin/jenzi/cloud-jini-bump-0730-1219` passed. Scoped oxlint passed for the changed shell, chat, and preview TypeScript files.
- Scoped shell `tsrs` reported TS2322 at unchanged `features/chat/src/react/kit.tsx:21` for the `IconButtonProps` `onPress` type. Chat and preview have no package-local `tsconfig.json` for the allowed invocation.
- Static test inventory counted 865 `test` or `it` declaration lines in tracked test and spec files before and after. The edited liveness suite contains six test declarations before and after. Runtime case counts are left to CI. No local tests or builds ran.
- The Cloud workspace has no sibling Jini checkout. Inspected the installed 0.7.31 dist declarations and implementation for `devops/dist/checks/package-lock`, `platform/dist/{process,process-probes,shell,shell-bytes}`, and `http-kit/dist/{node-bridge,node-body,node-body-refusal}`. No new non-glue modules were added and the Jini repository received no writes.
