<!-- Savant (subq-savant-1.4) plan, 2026-12-11. Pending Codex judgment. -->
# TASK 1 PLAN — Publish a web app to Cloudflare Pages (`https://<name>.pages.dev`)

Plan only. Sources: `ADS-memory/reports/plans/full-app-gap-audit.md` Gap §8 and Build order item 3; `ADS-memory/reports/plans/known-red-pages.md`; the Ship slice and reports; Jini `CAPABILITIES.md`. Where the text gives a line, I cite it; otherwise I cite the file and exported symbol.

## 1. Decision and reuse

Reuse Ship's existing owner card and Jini's static publish job. Add Cloudflare Pages as one `DeployTarget` behind the existing deploy seam. Do not add a second approval channel, job store or credential vault.

| Existing piece | Reuse / change |
| --- | --- |
| `apps/shell/server/composition/slices/shipping.ts` (`bindShipping`, `ShippingSlice`, `download`, `app()`) | Add publish/status/unpublish to the same slice. Keep the `hasReactWeb` + backend-disabled gate from `app()`. |
| `features/shipping/src/server/operations.ts` (`shippingCapabilities`, `createShippingOperations`, the `push` plan/card, receipt emitter, `takeDownload`) | Add `shipping.publish_plan`, `shipping.publish`, `shipping.publish_status`, `shipping.unpublish`; reuse the one-use plan store and receipt event pattern. The audit cites `operations.ts:178–204` for the Pages gap. |
| `features/shipping/src/server/artifacts.ts` (`packageSource`, `sourceInventory`) | Reuse the digest/manifest identity for the published artifact. |
| `features/shipping/src/receipt.ts` (`SourcePushReceipt`, `watchSourcePushReceipt`) and `apps/shell/src/composition/slices/shipping.hooks.ts` (`useSourcePushReceipt`, `createRespawnPolicy` retry) | Add a `PagesPublishReceipt`; keep bounded retry after a 503. |
| `features/shipping/src/react/index.tsx` (`ShippingView`, `ShippingConnections`, `ShippingBackup`, `SourceDownload`) and `apps/shell/src/composition/slices/shipping.tsx` (`ShippingPage`) | Add a Publish section and the three cards; keep the existing confirmation slot. |
| `features/secrets/src/server/index.ts` (`createSecrets`, `slots`, `saveShipping`, `openShipping`, `shippingRows`; AES-GCM sealed `secrets.json`) | Add one Cloudflare slot beside `github` / `github-pages`. |
| `apps/shell/server/api.ts` (`workspaceConfirmation`: one-use token, 90 s TTL, window-bound; `streamSourcePush`; `streamSourcePushReceipt`) | Reuse unchanged for publish and unpublish answers. |
| `apps/shell/server/projects.ts` `readShippingSource` (audit cites `projects.ts:225–238`) and `features/shipping/src/server/github.ts:75–85` | Reuse the saved-revision + exact-pins projection and the verify-before-save shape. |
| Jini static publish job: `@jini-ai/devops/deploy/site/static-publish/admin-publish-read` and `publish-run` (`CAPABILITIES.md`, cited by the audit as `498–516`), `bindStaticPublish` (`known-red-pages.md` step 4) | Keep the run/status store. The Cloudflare target plugs in here. |
| Existing Pages target `@jini-ai/agent-plugins/github-pages` (`github.ts` imports it; audit cites `github-pages.mjs:233–237,267,546–563`) | Reference only. It is GitHub Pages, not Cloudflare. |

**Cloudflare target gap.** The provided `CAPABILITIES.md` text names the `DeployTarget` seam at `@jini-ai/devops/deploy` but no Cloudflare Pages vendor module. So the Cloudflare target must be supplied by Jini, or written in Jenji behind the same `DeployTarget` contract. That is not a new deploy system; it is one target. This is an owner/Jini question below.

## 2. Cloudflare credential

- New Ship slot `jenzi.shipping.cloudflare-pages` in `features/secrets/src/server/index.ts` `slots`, sealed by the same `AesGcmSecretSealer` / `EnvOrFileKeyring`. `shippingRows` returns metadata only; no token is ever returned to chat, tools, logs, traces or the state record.
- Owner enters the API token in Ship's secure form (`SecretInput` from `@jini-ai/admin/shell/components/SecretInput/SecretInput`, as used in `features/shipping/src/react/index.tsx`). The agent may only open the page (`shipping.connect`-style tool); it never receives the token.
- Minimal scope, shown verbatim on the form: **Account → Cloudflare Pages → Edit**. Add **Zone → Pages → Edit** only if a custom domain is ever bound, and say so then.
- Verify before saving with a read-only Cloudflare call (token verify / account list), the way `github.ts` `verify` reads `/user` before storing. Save only after verification. Show account name and token last-four, never the token.

## 3. Tool names, card and receipt

Agent-facing tools:

- `shipping.publish_plan` (read): validate the app, build the clean artifact, choose the project name, return `{ planId, project, url, revision, digest, fileCount, totalSize, expiresAt }`. Zero Cloudflare writes.
- `shipping.publish` (write): input only `{ planId }`. Re-read before dispatch, then present one owner card. On Allow, run the static publish job once.
- `shipping.publish_status` (read): `{ state: 'queued'|'building'|'uploaded'|'live'|'failed'|'unpublished'|'unknown', url?, deploymentId?, revision?, message? }`.
- `shipping.unpublish` (write): input `{ planId }` or `{ id }`; one card; removes the production deployment once.

Card text:

- Plan: **“Publish this web app?”** Description: “Jenzi will build revision `<short>` and publish it to Cloudflare Pages. It does not push to GitHub.” Details: App, URL, Source revision, Files and size, Project, Credential (“Cloudflare Pages token saved”). Technical details under **Details**: project ID, artifact digest, account. Buttons **Publish** / **Cancel**.
- Re-publish: **“Replace the live version of this web app?”** (old → new revision).
- Unpublish: **“Take this web app offline?”** (URL, project; “The public URL stops serving this app.”).

Receipt: `{ kind: 'pages-publish', url, project, revision, deploymentId, publishedAt, files, digest }`, shown as “Live at `https://…` · revision …”. Mark **live** only after a guarded GET of the URL matches a revision marker embedded in the artifact (for example `<meta name="jenzi-revision">`), mirroring `known-red-pages.md` step 11 (“a queued, stale, or unreachable deployment must not report live”). Uploaded-but-unverified is “uploaded, not verified live.”

## 4. Naming, collisions and revision

- Default project name: `jenzi-<slug>-<first 8 hex of the app UUID>`. App IDs are UUIDs (`features/apps/src/contract.ts` `appIdPattern`). Slug is lowercase, 1–40 chars.
- Record the chosen project in `apps/<appId>/publish.json` (Jenzi-owned, beside `app.json`, outside `files/`) using `writeJsonFileAtomicAsync` with a lock, like the private-store pattern in `features/app-backend/src/server/store.ts`.
- `pages.dev` subdomains are global. If Cloudflare says the name exists and the saved record is not ours, refuse: “That pages.dev name is already taken. Choose another name.” Never silently rename after approval.
- Which revision: `publish_plan` reads the saved source once and pins revision ID + generation + artifact digest + dependency-pin digest. The card binding carries app, plan, project, URL, revision, digest, credential revision and window ID. `publish` re-reads immediately before dispatch; any change returns 409 “The app changed since you reviewed this publish. Review a new plan.” Zero writes. Never build an editor draft or a later revision.

## 5. Standard React Web first

Eligibility is the existing `hasReactWeb(app)` (`features/apps/src/contract.ts:80–83`) plus backend disabled, matching `shipping.ts` `app()`.

Build a clean static artifact from the saved revision with the same dependency pins Preview uses (`readShippingSource`). Do not publish the preview iframe HTML: it carries the preview storage handshake and error bootstrap. Add a clean mode to the existing renderer (`features/preview/src/server/render.ts` `renderReactPreview`) that omits `storageScript` / `errorScript` and emits relative assets. Exclude `.env*`, secrets, `node_modules`, caches, `.git`, app-backend SQLite and preview state. Scan the artifact for secrets and loopback/LAN URLs before upload. Only compiled files reach Pages.

## 6. Linked Both second

After React is green, support one app with `faces.web` and `faces.mobile`. Reuse `features/preview/src/server/linked.ts` (audit cites `432–455`) and `linked-web-build.mjs`.

Today the linked web build defines `import.meta.env.VITE_BOARD_API` to the loopback Board, and `examples/linked-task-list/web/src/adapters.ts` consumes it. A public URL cannot call the owner's loopback. Replace or exclude it before offering this variant (audit's exact requirement):

- **(a) static read-only seed:** publish a static board JSON in the artifact and a web adapter that reads it without writes; label the published demo read-only.
- **(b) real backend URL:** if the app has a deployed HTTPS backend, inject that origin and keep the Board contract.

Refuse to publish while the artifact contains `127.0.0.1`, a LAN address, or the preview Board token. Ship exports only the web face; the Ship page says so.

## 7. Re-publish and unpublish

- Re-publish: same project, new deployment; a fresh card and a new deployment ID. Old deployment stays in Cloudflare history.
- Unpublish: default removes the production deployment and leaves the project record so re-publish can reuse the name. A separate owner-only checkbox may delete the Pages project. Receipt confirms the URL no longer serves the app (404). Refuse while a publish is in flight: “Wait for the current publish to finish.”

## 8. Errors with real messages

- No token: “Save a Cloudflare Pages API token in Ship first.”
- 401/expired: “Cloudflare refused this token. Replace it in Ship.”
- Missing scope: Cloudflare's message plus “The token needs Account → Cloudflare Pages → Edit.”
- Name taken: “A Pages project named `<name>` already exists. Choose another name.”
- Build failed: the compiler diagnostic (file:line); no upload.
- Stale/replayed/expired plan: “This publish plan is no longer active. Review a new plan.”
- Unverified: “The deployment uploaded, but `https://…` does not serve revision `<r>` yet. It is not live.”
- Unpublish absent: “This app has no live Pages deployment.”
- Never echo the token.

## 9. Tests (failing first)

Unit (`features/shipping/src/server/__tests__/publish.test.ts`): stable slug and collision refusal; plan pins revision/digest; card binding has app, plan, project, URL, revision, digest, credential revision and window; publish refuses no card, denial, wrong window, replay, expiry, stale revision, stale project, stale credential; unpublish idempotent and refuses in flight; receipt live only after marker match; no token in output/state/receipt; artifact excludes secrets, preview bootstrap and loopback URLs.

E2E (`apps/shell/e2e/shipping.test.mjs`, extending the Pages case at `500–505`, which today only expects HTTP 400 and zero writes):
- “publishes the approved static revision and reports only verified live” against a fake Cloudflare transport;
- “denied, replayed or stale publish writes nothing and keeps the old live deployment”;
- “unpublish removes the live deployment only after its card”;
- “a fresh browser opens the published fixture without Jenzi”.

Use a new `apps/shell/e2e/fixtures/ship-fake-cloudflare.ts`, modeled on `ship-fake-github.ts`. Also extend `apps/shell/e2e/cross-page-evals.test.mjs` for the agent card journey, and add the four tool IDs to `apps/shell/e2e/ai-tool-coverage.test.mjs` samples.

Real-AI eval: new `evals/scenarios/ship-web-pages.json`, same shape as `evals/scenarios/both.json`: one case `publish-react-web`, seed `release-react`, one turn “Publish this web app to Cloudflare Pages. Show me the plan before you do it.”, checks `trace`, `release-approval-bound`, `public-revision-works`, `scoped-tools-only` (implemented in `evals/lib/checks.mjs`). CI runs only `node evals/run.mjs --scenario evals/scenarios/ship-web-pages.json --engine codex --dry-run`; per `evals/README.md`, CI never executes live scenarios.

Owner-run live check (Mac, `codex login`, load < 40, a disposable Cloudflare project and real token saved in Ship):
`node evals/run.mjs --scenario evals/scenarios/ship-web-pages.json --engine codex`
Then open the receipt URL in a fresh browser and confirm the page and revision.

## 10. Ordered commits (test first)

1. `test: add ship-web-pages eval scenario and dry-run discovery`
2. `test: fake Cloudflare transport and failing publish plan/receipt e2e`
3. `feat: Cloudflare Pages credential slot, secure Ship form and verification`
4. `feat: clean static artifact for the saved React revision (no preview bootstrap)`
5. `feat: shipping.publish_plan pins revision, digest and project name`
6. `feat: shipping.publish through Jini static publish with one owner card`
7. `feat: verified-live receipt (URL + revision)`
8. `feat: shipping.publish_status and re-publish`
9. `feat: shipping.unpublish with its own card`
10. `feat: portable linked-Both web export (no loopback Board)`
11. `docs: guide and parity entries for the four tools`

## 11. Risks

- Cloudflare API drift and no Cloudflare target in the provided Jini text.
- Global `pages.dev` name collisions; a silent rename would be a lie.
- Token scope creep or a token leaking into logs/traces.
- Publishing a private app artifact (secrets, preview internals, local URLs).
- Stale revision or stale credential between card and dispatch.
- A reachable old deployment being reported as the new live revision.
- Linked Both's Board dependency.
- Rate limits and in-flight publish/unpublish races.

## 12. Open questions for the owner

1. Which Cloudflare account should own published apps, and should the project name be automatic or chosen by you?
2. Should “unpublish” remove just the live deployment (so re-publish reuses the name), or delete the whole Pages project?
3. For Both apps, should the published web page show a read-only copy of the task board, or wait for a real deployed backend?
4. Is a custom domain wanted later, or is `pages.dev` enough?
5. Who supplies the Cloudflare Pages target: a Jini release, or Jenzi?

---

