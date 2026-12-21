# Restore active previews after a shell restart · M

Plan only. Claude approves or cuts, then Codex builds. The December 8 preview restart audit is recorded in the private lessons tracker (JPL). The plan also uses the source below.

## Scope and reuse

- First ship the Stage 5b restart gate: two linked apps that were previewing regain their distinct last-shown Web + Expo export pairs at the same URLs, without a Run click. No new daemon, fleet UI, crash-loop policy, native app restore, or LAN/Metro restart.
- Runner used a keyed registry and awaited reconciliation before serving (`src/main/project-{registry,provisioner}.ts`, `src/main/main.ts:327`). The checkout is absent. Report `20-tovu-runner-app-registry-prior-art.md` preserves the source in §3, the argv identity invariant in §6.4, and the two-app gate in §8, which corrects `12-server-reuse-plan.md` §7.2. Runner reconciles but never auto-starts. Jenzi adds restart only for known active previews.
- Current Tovu uses `apps/desktop/src/site-child-registry.ts` and `main/boot/own-server-boot.ts` to prove identity before acting. Published Jini `@jini-ai/sidecar` 0.7.8 `dist/daemon-registry.d.ts` checks PID liveness only. Its `supervision/{child-registry,child-process-inspection,keyed-serializer}.d.ts` provides child reaping, argv/parent inspection and keyed serialization. The shell owns these listeners in-process, so reuse the fail-closed policy and exact bind, not child adoption, PID files or signals.
- Restart glue only: Tovu stores verified identities via `site-child-registry.ts`. Jini has `@jini-ai/platform/fs` atomic JSON and locks, not Jenzi's app/export/view mapping. Checked Jini `CAPABILITIES.md`, installed `platform/dist/fs` and `sidecar/dist`. Extend the existing Expo pins mechanism and `features/apps/src/server/index.ts` lookup, not a second app registry.

## Steps and files

1. In `apps/shell/server/api.ts`, checkpoint only a validated visible `workspace.preview_shown` for an app, deduped across views, not `apps.list`, builds alone or raw stream connections. Clear the active marker on last deliberate hide/close and app Trash/removal. Abrupt disconnect is not a stop, and shutdown drains leases without clearing restart intent. Keep view IDs, diagnostics and leases boot-local. Verify `apps/shell/desktop.mjs` quit and renderer teardown don't masquerade as an explicit stop.
2. In `features/preview/src/server/{expo-cache,linked,build-cache}.ts`, use the existing locked `expo/pins.json` publication path. Keep a resumable marker with app ID, artifact key/revision and the minimum linked metadata. Pin the shown export separately if it differs from last-good. Keep the exact loopback listener roles/endpoints, per-app Board routing token and rule limit from that export. The bundles embed the Board endpoint/token, and the hash includes the token, so calling `linked.render` with a new token is not restoration. Keep the persisted token private, with no new exposure through logs or APIs.
3. Wire one bounded reconcile through `apps/shell/server/{api,project-tools,projects}.ts` and `composition/slices/preview.ts`, awaited before `start.mjs` exposes Preview. Validate known app/platform, app-scoped key and export contents (`index.html` and `web.html`) plus allowed endpoints. Rebind the shared pair once through `port-plan.ts` at the exact endpoints. Both owned binds must succeed before exposing URLs or registering Board tokens. Rehydrate only validated records and seed the build cache without rebuilding or rewriting source. Reconnecting views obtain fresh leases through the existing stream.
4. Missing app, bad record or incomplete export means unavailable, with no build or guessed replacement. A foreign listener means conflict and no returned/embed URL, proxy, adoption, signal or silent port fallback. Close any partial bind Jenzi opened and keep valid intent retryable. One bad record must not hide a healthy app. Report the conflict in the existing Preview error path. Old profiles without markers keep normal on-demand behavior.

## Named red → green tests

Add `apps/shell/e2e/preview-restart.test.mjs`. Reuse `action-fixture.mjs` `restartShell` or the same `startShell` close/start seam, `linked-demo.test.mjs` pair assertions and `expo-web-export.fixture.mjs`. Use repo-local scratch, a dedicated allowed port range, and already available offline inputs. For a lightweight lane reuse the narrow exporter-stub pattern in `trash.test.mjs`, keeping real artifacts, listeners, Board routing and shell lifecycle. Run only each named case after approval.

- **“Two active linked apps regain the same preview pairs when the isolated shell restarts.”** Record both active apps' distinct URLs, revisions, visible markers and Board routes, plus a third inactive app. Restart on the same profile and shell origin. Before opening Preview or making a tool call that could build, require old export URLs and Board routes to work for the right app. Reconnect/reload both views, assert the exact pairs and revisions, no new build, and no restored pair for the third app. Expected red: no listener at the old URL before on-demand build, which then changes the linked token/key. Green: both pairs serve the prior artifacts, independently.
- **“Restart refuses a stale preview record or a foreign listener on a recorded port.”** After a real checkpoint, exercise missing artifact and a fixture-owned listener occupying a recorded Board/static slot after shutdown. Require the first status/read to report the specific unavailable/conflict state without rebuilding or offering the URL. Assert the foreign listener is unchanged and no partial Jenzi bind leaks. Release the blocker and restart to recover the valid row only. Expected red: no boot reconciliation or preserved pair to recover. The no-adoption assertion may already pass on its own.
- Quote each actual red failure before editing, then rerun the same named case and record pass evidence. No tests run for this plan.

## Risks and questions

- Shared listener contention affects every linked pair in that profile. Exact binds must be atomic as a pair from the caller's perspective. Reject a live sibling shell the same way as any unowned listener. Do not reuse old fixture defaults or ports 5410–5419 or 9420.
- Owner: approve linked pairs as the first cut, with standalone Expo reusing `expo-preview.ts` last-good and React restoring separately via its existing renderer? React cannot recover older rendered HTML from the current in-memory cache.
- Owner: is “same preview” the rendered revision, routes and working Board API, or must in-memory demo Board rows and hidden/pop-out views also return? Recommend no Board data persistence or window reopening in this cut. Confirm last-deliberate-close semantics.
- Questions for Tovu: is there a current Runner checkout/ref with a newer restart policy than the captured reconcile-only implementation? If so, which file supersedes report §3?

## Coordinator review (2026-12-08): APPROVED with defaults taken
- First cut = linked Web + Expo pairs, as planned. Standalone Expo (last-good) and React follow in a later cut.
- "Same preview" = same rendered revision, URLs and a working Board API. No Board row persistence, no window reopening. Last deliberate close clears restart intent; quit/crash does not.
- Both named cases stand. Ports 5690–5699, heavy.lock, repo-local scratch. No new deps.
