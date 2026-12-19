# Linked Preview CSP timeout, 2026-12-19

- Done in `2ba6d75` on `jenzi/cloud-csp-1219`. The existing React and linked Preview cases now wait for the shown lease for the specific artifact returned by the forced refresh before probing. Both cases still require a browser `connect-src` violation for denied requests, successful access to the active room, cross-app denial, revocation on Stop, and zero hits on the unrelated listener.
- Reproduction evidence: [PR #18, run 50495817725, job 155808238042](https://github.com/AINSEP/Jenzi/actions/runs/50495817725/job/155808238042), head `19334b38`. The CI log shows one pass and one failure in this file. The linked case timed out after 10 seconds in `probe()` at line 45, called from line 85.
- The failing head, its base parent `6374723`, and the job's starting base `53f03fc` all have test blob `7e5bba71dc4cfbf2b6136da6693f4301802b985b`. The PR #18 diff includes opt-in shell reset plumbing and a shard 0 self-test change. It leaves the preview offer, acknowledgement, frame rendering, and CSP code alone. The failure ran on shard 1. Among base merges #15, #16, #17, #20, #23 and #24, #17 changes preview composition, specifically the Vue runtime asset path used by the Vue render branch. The two-refresh ordering is present in the base's existing room lifecycle and build cache. The source establishes the race window, while the CI log records the timeout without a frame navigation trace.

## Five Whys

1. Why did the linked case fail? The locator never observed the fixture text `Blocked by CSP` after submitting the unrelated URL. The immediately preceding active-room probe had already observed `Room joined`.
2. Why can the denial text disappear or never become visible to the locator? It is written into the current iframe document by the CSP event handler. A replacement resets the document and its output. The linked iframe is keyed by the artifact key in `features/preview/src/react/preview.tsx`.
3. Why can that iframe be replaced after the successful probe? Room Start changes the allowed origin and notifies the preview via `apps/shell/server/local-server.ts` and `project-tools.ts`. Clicking Refresh starts a separate forced build. On publication, `rememberBuild()` in `features/preview/src/server/build-cache.ts` assigns a fresh artifact key and notifies the preview again.
4. Why did the wait allow probing between those updates? The old test accepted any successful visible `workspace.preview_shown` response for the app. The origin-change view can already allow the room and be acknowledged while the forced build is still publishing.
5. Why can the two acknowledgements be distinguished? `apps/shell/server/api.ts` assigns the offered view a lease version. The forced refresh returns its artifact key, and the client acknowledges the lease version of the offered view. Matching both ties the wait to publication and display of the requested artifact.

Root: The existing E2E refresh wait can accept a room-origin-change acknowledgement while the forced refresh is still pending and can replace the frame during the next probe.

Layer: Jenzi shell E2E synchronization. No Jini gap identified.

## Verification

- `pnpm exec tsrs -p tsconfig.json --noEmit` in `apps/shell` passed with the pinned pnpm.
- `pnpm exec oxlint -c ../../.oxlintrc.json e2e/web-preview-server.test.mjs` in `apps/shell` passed with the pinned pnpm.
- This E2E file registers two cases before and two after. Local tests and builds were omitted per the job instructions. Fail-to-pass verification is through [PR #25](https://github.com/AINSEP/Jenzi/pull/25).
