# Swap app copies for the Jini 0.7.31 entry points (one group per job)
Read overnight-common-1218.md first. The banned test moves and the Jini-first gate apply in full. Model: gpt-6.2-sol.
"Swap" means: delete Jenzi's app-local copy, wire the app to the Jini entry point, and keep the behavior and the tests' claims. It does NOT mean internal reorganising, renames or any other refactor.
Your group is the one named in the launch prompt (S1, S2 or S3 below). Only touch your group's items.

Base: branch jenzi/cloud-swaps-<group lower-case>-1219 from origin/jenzi/cloud-jini-bump-0730-1219, the 0.7.31 bump branch, PR #32, which another job is still finishing. Open a draft PR with base jenzi/cloud-jini-bump-0730-1219. Before every push, run `git merge origin/jenzi/cloud-jini-bump-0730-1219`; resolve pnpm-lock.yaml conflicts by re-running `pnpm install`, never by hand. If the bump branch does not yet have the @jini-ai package you need at 0.7.31, bump only that package in the package.json that uses it.
For each item:
1. Read the item's spec, in ADS-memory/reports/jini-gap-specs-1219.md, jini-gap-specs-2-1219.md or the audit lines below.
2. Find the shipped export in node_modules/@jini-ai/<pkg> (its .d.ts and README). Jini PRs #209 (A), #210 (B) and #213 (C) shipped in 0.7.31.
3. Replace the app code with it, delete the now-dead app code, and keep the existing tests passing with their assertions unchanged. Only edit a test where it imported the deleted app function: point it at the Jini export or the app's public entry, with the same assertions.
4. If the shipped export doesn't fit, stop on that item and write the exact gap in the report under "Jini gaps": package@version, export, and what's missing.
Groups:
- S1, the audit swaps:
  (a) apps/shell/server/dependencies.ts:153-194, its own lockfile registry check → @jini-ai/devops/checks/package-lock verifyPackageLock.
  (b) features/chat/src/server/engine-liveness.ts: `ps` spawn, parseCpuTime and treeCpuMs → @jini-ai/platform/process listProcessUsage (pid, ppid, cpuSeconds). Keep the liveness watcher, and keep the copy from growing.
  (c) C1: apps/shell/server/api.ts readJson and the body reads in features/design/src/server/{assets,captures,preview-shots}.ts → @jini-ai/http-kit/node-bridge readBoundedBody, or the C1 collector as shipped.
  (d) C2: android-driver.ts, android-phone.ts, phone-logs.ts and features/preview/src/server/phone-usb.ts raw-stdout capture → the C2 bounded raw-stdout export.
- S2: A2, A4, A6 (only the card-claim seam; the store-publishing plugins are Jini's job), A7, A8.
- S3: B1, B4, B5, B6, B7. B9 is a withdrawal, so there's nothing to swap.
Finish: run `node development/ci/check-jini-first.mjs --base origin/jenzi/cloud-jini-bump-0730-1219`; it must pass. Then:
- remove each swapped file's entry from development/ci/jini-first-baseline.json;
- add a PR body line `Jini check: <entry points now used>`;
- report the lines deleted and added in each item, and the test counts before and after.
Write the report at ADS-memory/reports/jini-swaps-0731-<group>-1219.md, then mark the PR ready.
Rules: no local tsc, eslint or tests; use only scoped tsrs and oxlint. CI runs the suite. Never force-push.
