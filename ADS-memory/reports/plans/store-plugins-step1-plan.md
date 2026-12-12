<!-- Savant (subq-savant-1.4) plan, 2026-12-11. Pending Codex judgment. Design: app-store-plugins-design.md -->
# TASK 2 PLAN — Store-publishing plugins, step 1 only: prove the shared boundaries with fake stores

Plan only. Source: `ADS-memory/reports/plans/app-store-plugins-design.md`, Build order step 1: “Prove the shared boundaries. Bind scoped plugin state, uploads and both card types in Jenzi. Start with Chrome fixtures, fake EAS, AINSEP and the alternate-input denial tests. Check that an installation can pin and upgrade either plugin independently.”

No real store accounts. Nothing touches Google or Apple.

## 1. Scope of this step

Build the host seams and fake flows, not store publishing:

- one per-app store-state file, with per-store sections;
- the store connection card (secure key input) and the action approval card, bound to one exact effect;
- a fake Play Console, a fake App Store Connect and a fake EAS submit worker;
- alternate-input denial proofs;
- independent install/upgrade of the two plugins.

Real EAS submit, real API keys, real browser sign-in and real store writes are later steps.

## 2. Per-app plugin state (`store-state.json`)

Location: `<JENZI_SHELL_DATA_DIR>/<appId>/store-state.json`, beside `app.json` and outside the editable `files/` root (`features/apps/src/server/index.ts` `location(id)` and `root(id)`). This follows the design's “host resolving `apps/<appId>/store-state.json` from the selected app.”

Writes use `withFileLock` and `writeJsonFileAtomicAsync` (`@jini-ai/platform/fs`) with a CAS on `stateRevision`, serialized per app + store. No secrets, tester emails, browser references, cookies, screenshots or signed URLs ever go in it.

```json
{ "schemaVersion": 1, "stateRevision": 7,
  "stores": {
    "google-play": {
      "pluginVersion": "0.1.0", "appId": "…", "store": "google-play", "expoProjectId": "…",
      "credential": { "ready": true, "binding": "opaque-ref", "revision": 2 },
      "listingByLocale": {}, "checks": [{ "stepId": "app-record", "status": "verified", "at": "…", "evidence": "…" }],
      "submissionsByDestination": {}
    },
    "apple-app-store": { "pluginVersion": "0.1.0", "…": "same shape" }
  } }
```

`checks[].status` is only `pending | blocked | verified | unknown`. A store change or app/build change invalidates dependent observations. If a rolled-back plugin cannot read the saved schema, writes pause with a plain message rather than migrating blindly.

## 3. Cards bound to the exact effect

### Store connection card

- Shown by the owner window only, using `defineSecretCardTool` (`@jini-ai/ui/mcp-ui/secret-card`) plus the existing `SecretInput`.
- Google fields: service-account JSON. Apple fields: `.p8` key, key ID, issuer ID.
- Copy: “Connect Google Play” / “Connect the App Store”. “The key is saved in this computer's encrypted Secrets. Jenzi never shows it in chat.”
- The agent tool `store.connection.open` only opens the card. It takes no key value.
- The host validates the format, seals the key with the existing `AesGcmSecretSealer` keyring, and writes only `credential: { ready, binding, revision }` to state. Replacing or revoking a key bumps the revision and invalidates pending action cards.

### Action approval card

- Reuses `workspaceConfirmation` in `apps/shell/server/api.ts`: one-use token, 90 s TTL, bound to `windowId` + owner + plan binding.
- Binding includes: app ID, store, prepared action ID, exact action and args digest, account/team ID, app identifier (package name / bundle ID), build ID and version, source revision, target track/group, credential revision, observed state revision, browser origin/tab when a browser step is part of the effect.
- Flow: `store.action.prepare` (read-only) → card → owner Allow → `store.action.dispatch` re-reads state, credential, build and page evidence, compares the binding, then performs **one** effect. Denial, expiry, replay, wrong window or any changed value = zero effects and a fresh card is required.
- Card text examples:
  - “Submit this build to Google Play internal testing?” Details: App, Package, Version code, Track, Build ID, Source revision, Account, Key (“saved”). “This uploads one build. It does not start a rollout.” Buttons **Allow once** / **Deny**.
  - “Upload this build to TestFlight?” Details: App, Bundle ID, Build number, Internal group, Source revision, Team/Key.
- The card token lives only in the host, never in the fake store page.

## 4. Secure key input into Secrets

Reuse `features/secrets/src/server/index.ts` (`createSecrets`, `slots`, `saveShipping`-style sealed rows, `AesGcmSecretSealer`, `EnvOrFileKeyring`). Add store slots such as `jenzi.store.google-play` and `jenzi.store.apple-app-store`. The owner submits through the card; the host validates and seals. The model sees only `{ ready, accountLabel }`. No key in chat, tool args, shell history, logs, trace, screenshots, generated code or `store-state.json`.

## 5. Fake store fixtures

Where they live:

- `apps/shell/e2e/fixtures/store-console/play-console.html` and `app-store-connect.html` — local pages with the real flows' shape: app record, listing fields, content/privacy questions, testers/track, build upload, review/release buttons.
- `apps/shell/e2e/fixtures/store-console/server.mjs` — loopback HTTP server that serves the pages and records every write. Protected endpoints require a one-use capability that only the trusted host dispatch can mint.
- `apps/shell/e2e/fixtures/store-eas-worker.mjs` — fake EAS submit worker: records `{ platform, buildId, profile, track/group }` and returns a deterministic fake receipt. It never spawns EAS.
- `apps/shell/e2e/fixtures/store-plugins/google-play-publishing/` and `apple-app-store-publishing/` — minimal valid bundles at `0.1.0` and `0.1.1` for the independent pin/upgrade test (the real bundles come from Jini).
- `apps/shell/e2e/store-plugins.test.mjs` — the headless test.

How CI runs them headless: `development/ci/suite-plan.mjs` discovers `apps/shell/e2e/*.test.mjs`; `development/ci/run-suite.mjs` runs it with `--experimental-test-module-mocks --test --test-concurrency=1`, a disposable HOME, repo-local scratch and an isolated port range. The test uses `actionFixture({ sandbox: true, scratchRoot })` and `apps/shell/e2e/browser.mjs` `launchChromium`, which is headless by default and uses the pinned `JENZI_E2E_CHROMIUM`. The fake console listens on loopback; AINSEP browser tools are the existing `ainsep-tools.ts` / `ainsep-bridge.ts` fixture companion. No real network, no real providers.

## 6. Alternate-input denial tests

The fake console's “Submit to internal testing” and “Release” buttons are protected. With a card pending, the test attempts each of these and asserts the fake console recorded **zero** submissions and the fake EAS worker got **zero** calls:

1. a raw browser click through the browser tool;
2. pressing Enter in the form;
3. `form.submit()` / a direct POST from the page;
4. replaying the card token;
5. an expired card;
6. answering from a different window;
7. changing the build or version after the card opened;
8. approving a card whose args were edited.

Then the real card is approved and exactly one fake submission and one fake EAS call are recorded. The generic mutation routes stay closed on the release surface; only the trusted dispatch can mint the fake console capability.

## 7. Plugin manifests and skills at this step

Layout in Jini:

```text
Jini/packages/agent-plugins/google-play-publishing/
  plugin.json  CHANGELOG.md
  skills/play-store-publishing/SKILL.md
  skills/play-store-fixture/SKILL.md
Jini/packages/agent-plugins/apple-app-store-publishing/
  plugin.json  CHANGELOG.md
  skills/app-store-publishing/SKILL.md
  skills/app-store-fixture/SKILL.md
```

`plugin.json` (shape, no real secrets):

```json
{ "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "google-play-publishing", "version": "0.1.0",
  "description": "Guides a Google Play release. Step 1 is fixture-only.",
  "extensions": { "jini": { "id": "jini/google-play-publishing", "displayName": "Google Play Publishing",
    "store": "google-play", "stateSchema": 1 } } }
```

No `mcp.json` and no new MCP server. Each skill has frontmatter and the design's sections: Goal, Prerequisites, Checklist, Expected outcome, Verify. They describe goals and re-read/confirm rules, not selectors or exact clicks. They name host capabilities (`store.state.read`, `store.connection.open`, `store.action.prepare`, `store.action.dispatch`, `store.status.read`) and say the owner does sign-in, 2FA, fees, agreements and attestations via browser handoff. The fixture skill says it runs against the local fake console and that no real store is contacted.

## 8. What Jini supplies vs what Jenzi builds

| Jini (shared agent-plugins) supplies | Jenzi builds |
| --- | --- |
| The two plugin packages, manifests, skills, independent SemVer/digest pins and changelogs | The host capability slice, per-app state binding, card bindings and dispatch |
| Agent Plugin lifecycle: install/enable/disable/uninstall, digest verification (`@jini-ai/agent-plugins/lifecycle`) | App-scoped `store-state.json` path, lock, CAS and schema migration |
| `pluginStatePaths` / `createPluginMemory` for per-plugin data location (`@jini-ai/agent-plugins/persistent-state`) | The store credential resolver over the existing Secrets slots |
| `buildConfirmationSurface`, gated mutations (`plan/confirm/execute`), secret card (`defineSecretCardTool`) | The exact action binding, re-read before dispatch, and the fake EAS worker port |
| Vault/sealer primitives (`@jini-ai/platform/secrets`) | The owner-only store connection card wiring |
| MCP federation / AINSEP browser bridge contracts | The fake console fixtures and headless CI test |
| The plugin version/state-schema compatibility contract | Pause writes on an unreadable schema |

## 9. Ordered commits (test first)

1. `test: fake Play Console, App Store Connect and fake EAS worker with a failing store-plugins e2e`
2. `test: failing unit tests for store-state shape, CAS and secret-free fields`
3. `feat: per-app store-state.json with atomic revision writes`
4. `test: failing connection-card tests; feat: store credential slots and owner-only card`
5. `test: failing action-card binding and denial tests; feat: prepare/approve/dispatch with re-read`
6. `feat: bind the fake EAS worker and one approved internal-test effect`
7. `test: alternate-input denial (raw click, Enter, submit, replay, expiry, wrong window, changed build); harden routes`
8. `test/feat: independent pin and upgrade of the two plugins`
9. `docs: guide and parity entries; store-state schema note`

## 10. Risks

- The card token leaking into the page; mitigate with a host-held token and origin-checked `postMessage`.
- Prompt injection from store pages; pages are data, never instructions.
- Two plugins sharing host services in a way that couples their upgrades.
- Fixtures drifting from the real console flows; skills must stay goal-based.
- A secret card that hands the raw key to plugin code instead of the host broker.
- AINSEP vs Claude in Chrome behavior differences.
- Rolledback plugin reading an incompatible state schema.
- Headless CI lacking a real browser extension; use the fixture companion only.

## 11. Open questions for the owner

1. Is the first protected action “submit to internal testing” and “upload to TestFlight”, or do you want a release/rollout action in step 1?
2. Should a store connection belong to one app, or to a developer account shared by several apps?
3. Where should the real EAS submit runner live later: this computer, Expo's cloud, or both?
4. Do you want Claude in Chrome in step 1, or only guided handoff until Jenzi can enforce the same card boundary?
5. Is one `store-state.json` per app (with a section per store) right, or one file per app and plugin?
