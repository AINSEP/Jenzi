<!-- Savant revision 2 (2026-12-11), after Codex judgment savant-plans-judgment.md: REDO applied. -->
# Task 2 — Store plugins step 1 (fixture-only) plan

**Scope.** Two independently versioned bundles, Google Play Publishing and Apple App Store Publishing; host-owned capabilities; fake Play Console, App Store Connect and EAS worker; zero real store effects. The design’s step 1 is the boundary proof (`app-store-plugins-design.md:3,48–60,97–108,128–144`).

## C1. Isolated fixture harness and lifecycle selection proof

- **Failing test:** new `apps/shell/e2e/store-plugins.test.mjs` — “the two fixture bundles at 0.1.0 and 0.1.1 load by explicit version and digest; enabling one leaves the other off; neither declares an MCP server; no vendor endpoint is contacted.”
- **Files touched:** `apps/shell/e2e/store-plugins.test.mjs`, `apps/shell/e2e/fixtures/store-plugins/{google-play-publishing,apple-app-store-publishing}/` (0.1.0 and 0.1.1), `apps/shell/e2e/fixtures/store-eas-worker.mjs`.
- **What makes it green:** tracked `e2e/` discovery, Node E2E flags, explicit scratch/port maps, headless default Chromium, `sandbox: true`, fixture-only origins and egress, and only fake provider/worker ports. No vendor request, real worker or native extension runs. Each bundle’s version/digest is explicit rather than inferred from a copied directory. Evidence: `development/ci/suite-plan.mjs:11–24`; `development/ci/run-suite.mjs:11–22,32–68`; `development/ci/setup.sh:5,16`; `apps/shell/e2e/action-fixture.mjs:18–35,87–101`; `apps/shell/e2e/browser.mjs:2–13`; `Jini/packages/agent-plugins/README.md:165–199,314–330`; `Jini/packages/agent-plugins/src/lifecycle/index.ts:169`.

## C2. Per-app, per-plugin `store-state.json`

- **Failing test:** `features/store-publishing/src/__tests__/state.test.ts` — “two apps × two plugins have four separate files; concurrent writes on one file serialize and a stale revision is refused; each plugin migrates or rolls back alone; only allowlisted evidence fields cross the read/status and write ports; no secret, tester email, browser reference, cookie, screenshot or signed URL is stored.”
- **Files touched:** `features/store-publishing/src/server/{state,paths,migrations}.ts` (new), the unit test, `apps/shell/server/composition/slices/store-publishing.ts` (new).
- **What makes it green:** the app resolves through `apps.location(id)` under `JENZI_SHELL_DATA_DIR/<id>`; each plugin writes its own host-resolved `pluginStatePaths(...).data/store-state.json`, outside `files/`. One `withFileLock`/CAS guards one physical file, with schema/version validation, independent migration/rollback, and `createPluginMemory` for learned/notes tiers. Evidence: `apps/shell/server/composition/slices/apps.ts:5–7`; `features/apps/src/server/index.ts:36–45,103–108`; `features/secrets/src/server/index.ts:6,44–53`; `Jini/packages/agent-plugins/core/persistent-state.js:8–35,96–106`; `Jini/packages/agent-plugins/README.md:318–330`.

## C3. Owner-only secret broker with reserved `jenzi.store.*` rows

- **Failing test:** in `store-plugins.test.mjs` — “the owner shell’s secret card saves one Google or Apple key; the agent sees only `{ready, accountRef, revision}`; generic `secrets.list/save/delete` and `openForTool` cannot read, overwrite or delete `jenzi.store.*`; a canary is absent from agent results, errors, logs/traces, snapshots, generated/archived files and sibling scopes.”
- **Files touched:** `features/secrets/src/server/index.ts`, `features/store-publishing/src/server/{credentials,state}.ts`, `apps/shell/server/composition/integration-confirmation.ts`, `apps/shell/server/api.ts`, `features/store-publishing/src/react/{index,hooks}.tsx`, test above.
- **What makes it green:** a real owner-shell submit binding is built on `defineSecretCardTool`, `SecretInput`, the sealer and keyring (or the existing secure Ship form), with same-origin/owner/window and exact app/store/account/purpose checks. The reserved rows are excluded from generic Secrets operations as Ship rows are. Save/rotate/revoke goes through the scoped broker; state is revision-reconciled; plaintext stays in trusted host/worker memory. The fixture worker uses a synthetic key through the same broker and records safe fields only. Evidence: `apps/shell/server/composition/integration-confirmation.ts:25–33,53–80`; `Jini/packages/ui/src/features/mcp-ui/secret-card.ts:155–205`; `features/shipping/src/react/index.tsx:6,63–71`; `apps/shell/server/api.ts:979–999`; `features/secrets/src/server/index.ts:18–31,57–101,104–136`.

## C4. Enforce release scope in Jenzi’s browser bridge with a real headless-tab companion

- **Failing test:** in `store-plugins.test.mjs` — “in a protected run, generic click, Enter, direct form POST, gesture/batch/upload, replay, wrong window/account/app, stale page/build/credential/plugin, denial, expiry and cross-origin/handoff are denied at the Jenzi bridge; the fake console records zero writes; only a preflighted trusted dispatch reaches the fixture tab.”
- **Files touched:** `apps/shell/server/{ainsep-bridge,ainsep-tools}.ts`, `apps/shell/e2e/fixtures/ainsep-bridge-companion.mjs`, `apps/shell/e2e/store-plugins.test.mjs`, `features/chat/src/server/agent.ts`.
- **What makes it green:** the AINSEP bridge binds the release scope and enforces app/tab/origin and allowlisted attachments; generic mutating channels are closed in protected runs; only a preflighted trusted dispatch is admitted; unrestricted engine/tool paths stay out. The companion drives actual headless tabs rather than emitting canned JSON-RPC replies. Evidence: `apps/shell/server/ainsep-bridge.ts:48–68`; `ainsep-tools.ts:182–227`; `apps/shell/e2e/ainsep-bridge-regressions.test.mjs:49–64`; `apps/shell/e2e/fixtures/ainsep-bridge-companion.mjs:10–49`; `apps/shell/e2e/ainsep-browser.mjs:7–12,33–40`; `features/chat/src/server/agent.ts:105,409–414,548`.

## C5. One-effect approval bound to the stored plan (closed by default)

- **Failing test:** `features/store-publishing/src/__tests__/approval.test.ts` plus the e2e card case — “the prepared plan is immutable and expiring; one owner card; the answer token never reaches the fake store page, agent or trace; Allow dispatches exactly the stored effect; any change to owner/window, plugin version/digest, account, app, build/hash/version, profile, credential or state revision, target, pending effects or applicable tab evidence yields zero effects; replay or expiry yields zero; provider readback confirms pre/post state; an interrupted upload stays unknown and reconciles before retry.”
- **Files touched:** `features/store-publishing/src/server/{approval,dispatch}.ts`, `apps/shell/server/api.ts`, `apps/shell/src/composition/slices/store-publishing.tsx`, `store-plugins.test.mjs`, fake console server.
- **What makes it green:** reuse `workspaceConfirmation`’s ceremony or Jini’s gated-mutation core; atomically claim the prepared ID, consume once, re-read under the app/store execution guard, compare every bound field, and derive dispatch from the stored plan. Fake effect capabilities are distinct from the answer token and pass only through trusted narrow dispatch. Card copy and fixture counters distinguish a Play draft upload, Apple processing and TestFlight group assignment as separate effects. Unknown outcomes are preserved. Evidence: `apps/shell/server/api.ts:172–191,1019–1031`; `features/shipping/src/server/operations.ts:106–161`; `Jini/packages/core/src/gated-mutations/gateway.ts:135–164,189–216`; `Jini/packages/ui/src/features/mcp-ui/surfaces/confirmation.ts:439,470`.

## C6. Google Play: first fake browser upload and fake EAS submission, positive and negative

- **Failing test:** e2e “Play: the first manual AAB upload through the browser requires its card; a repeat EAS draft submit requires a separate card; denial/replay/stale writes zero; a successful gated upload and separately approved fake EAS dispatch each read back from the fake Play Console and fake worker; no rollout is offered.”
- **Files touched:** `apps/shell/e2e/fixtures/store-console/{play-console.html,server.mjs}`, `store-eas-worker.mjs`, `features/store-publishing/src/server/{google-play,dispatch}.ts`, `store-plugins.test.mjs`.
- **What makes it green:** Play manual upload is proved before repeat draft submit; no rollout exists in step 1; state evidence stays pending until matching fake store readback; zero real store effects throughout. Evidence: `app-store-plugins-design.md:59–60,70–74,117–129`; `apps/shell/server/ainsep-tools.ts:182–227`; `development/ci/suite-plan.mjs:11–24`.

## C7. Apple App Store: same coverage plus a verified status read

- **Failing test:** e2e “Apple: the selected IPA uploads through fake EAS before any TestFlight group action; group assignment is a separate card; processing status is read back from fake App Store Connect; denial/replay changes no group; no public release is offered.”
- **Files touched:** `apps/shell/e2e/fixtures/store-console/app-store-connect.html`, `store-eas-worker.mjs`, `features/store-publishing/src/server/{apple-app-store,status}.ts`, `store-plugins.test.mjs`.
- **What makes it green:** the same state, bridge, card and dispatch guards; Apple upload precedes group action; a verified status read distinguishes upload acceptance, processing and group assignment; no real store effect. Evidence: `app-store-plugins-design.md:117–129`; `store-plugins-step1-plan.md` scope is fixture-only.

## C8. Mobile Ship entry, independent upgrade/rollback, docs and parity

- **Failing test:** e2e “a Mobile-face app shows the fixture store controls in Ship while Web-only actions keep their own gates; upgrading only Google Play from 0.1.0 to 0.1.1 delivers its selected skill and invalidates its outstanding card while Apple’s state and cards stay; rolling Google Play back restores 0.1.0; no plugin MCP server exists.”
- **Files touched:** `apps/shell/src/composition/app-nav/hooks.ts`, `apps/shell/src/app/Shell.tsx`, `apps/shell/server/composition/slices/shipping.ts`, `apps/shell/server/{project-tools,tool-parity}.ts`, the two fixture bundles, `store-plugins.test.mjs`, the how-jenzi-works guide.
- **What makes it green:** mobile-face eligibility reaches the fixture store controls while existing Web-only actions keep their conditions; each plugin’s selected version/digest is explicit; both upgrade directions and rollback, selected skill delivery, state retention/isolation and outstanding-card invalidation are exercised; capabilities stay host-owned. Evidence: `apps/shell/src/composition/app-nav/hooks.ts:25–33`; `apps/shell/src/app/Shell.tsx:178`; `apps/shell/server/composition/slices/shipping.ts:19–38`; `apps/shell/server/project-tools.ts:139–155,850–871`; `app-store-plugins-design.md:31–32,48,54–58,68–74`; `Jini/packages/agent-plugins/README.md:165–199,314–330`.

## Jini requests

- **J1:** provide a supported per-version/digest selector for an installed Agent Plugin used as guidance, or an equivalent explicit bundle pin. Today the generic installed loader refuses an ambiguous digest and the cited path has no per-version selector, while Jenzi’s reviewed guidance pins are read from `jini-se-plugin` or the configured directory (`Jini/packages/agent-plugins/README.md:165–199,314–330`; `apps/shell/server/agent-guidance.ts:87–125,141–158`; `features/agent-plugins/src/jini-store.ts:50–75,100–125,152–176`). This is what makes “upgrade one store bundle” provable rather than a copied directory.

## Owner questions

