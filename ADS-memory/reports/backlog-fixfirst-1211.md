# Fix-first verification for `jenzi/backlog-1210`

The starting revision was `93c5aed`. The findings come from `c7adc22`. The tests below ran on the Linux cloud machine with Node 24.22.3. Chromium ran through Playwright. The Expo tests used the installed example and a separate real Expo 58.1.1 SDK. The no-download checks ran with the example SDK absent. Desktop compatibility remains unverified.

## Failures reproduced before each fix

| Check | Observed failure | Result after the change |
| --- | --- | --- |
| phone-qr, linked-demo, linked-preview-browser, linked-legacy-layout | All four hit `EACCES: permission denied, unlink` on a sealed guidance package’s `CHANGELOG.md`. The browser process survived the failed hook. | 7/7 checks passed. Chromium closes within the child test before parent teardown. Each fixture unseals guidance before deleting its profile. |
| Apps grid | Got React, React Native (Expo), Web + Expo and React for the four fixtures. | Web, Mobile, Both and Both, including Web grown to Both. |
| Web and Phone | At 950 px high the Web frame began at y=716 and Add task at y=1147. The approval said “Jenzi needs these packages to build the web page” even though Web worked. | 9/9 linked-web-face checks passed, including at least 400 visible pixels, the entire Add task button and Phone-only copy. A blocked legacy build still explains its Web dependency. |
| Two member flows | Both stopped at “generated app has no data endpoint”. Browser sign-in then lost the host-only cookie over HTTP, and removing the app left its listener answering requests. | The seven existing backend journeys passed and the new Trash/restore check passed separately. Only signed-in members can read their app’s published records. Admin and sibling sessions fail. The member listener uses HTTP on loopback with an HttpOnly, SameSite=Strict cookie and a separate host per app. |
| Ship | “shipping.publish_plan is not available”. The Ship screen lacked “Check Pages status”. The starter bundle included `__jenziPreviewRenderFault`. | 8/8 Ship tests passed with SQLite tracing. The reporter recorded all three Pages tools. Fake GitHub saw zero writes on denial, replay and stale reviews, one approved non-force ref update and no live result until the build commit and public HTML matched. No real site was published. |
| Design | “folders.probe answered 400” surfaced as browser errors while rendering the twelve screens. | 2/2 passed. Capability discovery returns availability. Attempting to pick without a native chooser still fails. |

The four CI failures exposed product gaps. The teardown failures were fixture bugs. No checks or allowlists were relaxed. The source check passed lint, typechecking and the existing nine reviewed boundary findings. The local Ship trace held 17 runs, 17 turns and 17 tool calls.

## Tool coverage prerequisite

At `e328a8b`, `git show HEAD:development/ci/allowlist.json` reported “does not exist in 'HEAD'” and `development/ci/bootstrap-allowlist.ref` was also absent. After the shards pass, `development/ci/check-tool-coverage.mjs` reads the base allowlist or this bootstrap pin and then reads the current allowlist. The [original build report](jenzi-ci-tool-coverage-build-report.md) records why no baseline was frozen.

To unblock the gate, use the same successful run’s three `fixture-tools-*` artifacts with the pinned Jini payloads. Review the executable IDs with no passing proof, add proof or an exact-ID follow-up for each reviewed gap, commit the reviewed `development/ci/allowlist.json`, then pin that commit’s full SHA in `development/ci/bootstrap-allowlist.ref` for bases without the file. Run `node development/ci/check-tool-coverage.mjs .ci 3` with the artifacts unpacked under `.ci/fixture-tools-{0,1,2}`. This batch grants no exceptions.

## Reuse and commits

Jini has `@jini-ai/user-management` for provisioning, password sign-in and sessions and `@jini-ai/cms` for published records. It has no Jenzi per-app loopback listener or port lifecycle. Searched `Jini/CAPABILITIES.md`, `Jini/packages/{user-management,cms,admin}` and `features/app-backend/node_modules/@jini-ai/{user-management,cms}/dist`. The new `features/app-backend/src/server/member-site.ts` binds those services to the separate visitor origin. Ship reuses the Jini GitHub Pages target, guarded HTTP, deploy host kit, plan store and publish result view.

The pre-push rebase replayed the trace series. Merge `7d8c82c` restored the original parent without a second content change. The preview package refusal from `e3c50d6` remains in place.

- Original trace commits include `51a184c`, `0b8524a`, `f13b87a`, `0ed5a53`, `35041a2`, `c8b1fda`, `0794170`, `f8f1cf3`, `007a136`, `19d94a3`, `a4454e3`, `e467e8f`, `c461f62`, `941e0c2`, `19791e3`, `d1eeb7d`.
- Replayed trace commits include `1b57170`, `a232a26`, `3b2f08a`, `69aeb5a`, `fa20f74`, `283260b`, `8ae6ef1`, `5a5502b`, `85f9466`, `500a57c`, `ff24c5e`, `fc8867e`, `d3e9e9e`, `f8e5391`, `73eee02`, `9dcb6ff`.
- Merge, reproducers and fixes include `7d8c82c`, `f7ea348`, `5ac5a00`, `5a2bbc5`, `092dc20`, `b468df1`, `1427318`, `963415c`, `00d635c`, `464d3f6`, `beb68a8`, `34977db`, `f492425`, `c145525`, `1951b00`, `dee55df`, `9b4c6ed`, `492edb0`, `4d3afc9`.
