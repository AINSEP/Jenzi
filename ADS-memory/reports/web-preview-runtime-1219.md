# Web preview runtime follow-up — 2026-12-19

Branch `jenzi/cloud-e2-1219`, [PR #22](https://github.com/AINSEP/Jenzi/pull/22), targeting `jenzi/real-ai-evals-1211`.

| Item | Status |
| --- | --- |
| Compare the base, PR #20 and PR #22 and inspect the pinned Node reader | Done. See CI evidence below. |
| Local app server Stop and disconnect | Done in `9fc9828`. The original Stop and disconnect case passed in CI. LAN fixture caller corrected in `536b83c`. |
| Web preview logs in a foreign window | Done in `5874e98` and `a0c7264`, with CI correction `25ea489`. The original case passed in CI. Eval caller compatibility restored in `c94c6fd`. |
| PR #20 async-crash response timeout | Historical failure. The same case passed on the base and PR #22. Its precise trigger remains unverified. |

## CI evidence

- The current base run `50495767071` had no completed jobs when inspected. The latest completed base run with results for both files, `50472676489` at `7d85197`, reported both named tests passing even though the shard failed overall. Both also passed in the last green base run `50467261663` at `4a9db9e`. Both base commits have the same fixture blobs as PR #22. [Latest completed base shard](https://github.com/AINSEP/Jenzi/actions/runs/50472676489/job/155737095159) · [Green base shard](https://github.com/AINSEP/Jenzi/actions/runs/50467261663/job/155720110415)
- Before the reader swap, PR #20 passed the local-server and web-logs cases. Its earlier timeout was in the async-crash case at line 84, waiting for the `unhandledrejection` tool response after clicking. That establishes a preview fixture failure before the reader swap and identifies a different wait from the PR #22 failure. [PR #20 shard](https://github.com/AINSEP/Jenzi/actions/runs/50465258355/job/155713789772)
- PR #22 at `27bcea6` passed the async-crash case, but the listener test emitted `connect ECONNRESET 127.0.0.1:5413`. The run recorded five agent turns in that test, including the second start after the explicit Stop. The web-logs test recorded the fourth agent turn and then failed retrieving the foreign tab's reply at `action-fixture.mjs:165`. The logs identify neither the browser's navigation trigger nor the specific socket that Web/Node closed. [PR #22 failing shard](https://github.com/AINSEP/Jenzi/actions/runs/50482511667/job/155767435099)

The pinned `@jini-ai/http-kit@0.7.20` re-exports `readBoundedBody` from `dist/node-body.js`. The declared-length check returns `too-large` before reading. Streamed overflow exits `incoming.iterator({ destroyOnReturn: false })`, allowing Jenzi to send its 413 with `Connection: close`. An incomplete request or iterator error produces `interrupted`; the local route destroys the response in that case. The CI error came from the TCP connect syscall and the test had already completed its small POSTs. The Speech and member sign-in readers serve separate routes. The evidence points to two Jenzi fixture races. The published reader stays in place.

## Five Whys — local listener closure

1. The test failed because its new TCP connection received a reset, as shown by `syscall: 'connect'`.
2. The only bare TCP connect in the test was the closure probe. Its old loop accepted refusal and threw a reset, even during teardown.
3. The probe could run during shutdown because the fixture started it immediately after a browser click or tab close. Those operations can finish before the owner's HTTP stop request or disconnect watchdog finishes.
4. Teardown closes the listening handle and destroys accepted connections separately in `server/local-server-http.ts`, so a connect concurrent with teardown can overlap both steps.
5. The fixture used speculative new handshakes as its shutdown signal. It now observes a real close on an already-connected socket and then demands refusal on a fresh connection.

**Root** — The fixture probed the port concurrently with listener shutdown.

**Layer** — App, local-server E2E fixture.

## Five Whys — foreign preview log inspection

1. The test failed because Playwright evaluated a document whose execution context was destroyed.
2. The failing evaluation read `window.__fixtureReply` after the start receipt, creating a separate browser round trip.
3. The observer was bound to that document, even after it had seen the terminal stream frame. The job log recorded the agent turn completing before the failed evaluation.
4. The helper passed only the provider settings response as a sibling startup barrier and had no Playwright-side receipt for the terminal frame.
5. The fixture treated a document-scoped promise as durable reply evidence. It now waits for the foreign Code pane's loaded state and hands the real terminal SSE frame to Playwright from the stream observer before forwarding the chunk to the app.

**Root** — The fixture tried to retrieve completed reply evidence from a transient browser document.

**Layer** — App, browser E2E fixture. The navigation trigger is unverified.

## Five Whys — CI reply-observer regression

1. Shards 1 and 3 timed out waiting for the Playwright console event in multiple browser fixtures.
2. The observer did not publish when the completed turn reached the terminal stream frame.
3. Its matcher required the event field to start the frame.
4. Jenzi's durable follow calls `openToolStream`, which writes the replay cursor as an `id:` field before `event: end` in `server/api.ts`.
5. The observer moved delivery out of the document using the old matcher while dropping the stream-close fallback that used to handle cursor-prefixed frames. The correction accepts the terminal field after the cursor and restores the close fallback. The existing assertion still requires a succeeded terminal event.

**Root** — The fixture's terminal matcher made an incorrect assumption about the field order in Jenzi's SSE frames.

**Layer** — App, shared browser E2E fixture. [First verification run](https://github.com/AINSEP/Jenzi/actions/runs/50496388257)

## Second verification run

The two originally failing cases and the PR #20 async-crash case passed. Shard 0 found two remaining caller regressions. The eval harness reads the page-level reply promise, which is now preserved for those callers. The LAN case still called the removed polling helper and now uses the real listener close event. Shards 1–3, desktop walk and linked starter passed. The final check is pending on the corrected head. [Shard 0](https://github.com/AINSEP/Jenzi/actions/runs/50503276746/job/155831109904)

## Verification

- Shell-only `pnpm exec tsrs -p tsconfig.json --noEmit` passed.
- Shell-only `pnpm exec oxlint -c ../../.oxlintrc.json` on the four changed fixture files passed with zero diagnostics.
- The two affected suites contain seven tests before and after. The scope, redaction, failure and shutdown assertions remain covered. No tests or builds ran locally. Jenzi CI is the pass/fail authority.

## Jini gaps

None identified for these two failures.
