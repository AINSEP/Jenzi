> Historical draft. Use the [revised starter design](app-factory-starter-v2.md) for the approved Ledger default, adapter boundaries and acceptance checks.

**Skills loaded.** `AI-Dev-Shop/agents/software-architect/skills.md` v2.3.2 loaded and applied. I used its design and implementation-outline guidance: architecture decisions, system design, design patterns, coding foundations, implementation guardrails, feature-slice design, hexagonal architecture, package extensibility, API design, security review, Expo/React Native, function-quality assessment, and critical-internal-constraints evaluation. No files were written and no tools were called. A constitution check cannot be completed here because `governance/constitution.md` was not supplied; no compliance claim is made.

## Decision

Use a **shared framework-free core plus host-injected platform adapters**, inside the approved `core/` + `web/` + `mobile/` app layout. This is ports-and-adapters at the behavior layer, not a universal UI layer.

| Candidate | Fit | Verdict |
|---|---|---|
| Shared core + injected adapters | Strong: matches the spec’s “one shared brain” and the owner’s swap requirement | **Chosen** |
| Duplicate web and Expo implementations | Weak: drifts, creates two form/policy owners | Rejected |
| One universal UI abstraction | Weak: the approved spec says Expo UI looks wrong on web and there is no web preview of the mobile app | Rejected |
| Adopt a third-party navigation/form/storage framework | Medium: duplicates Jini owners and reduces host injection | Rejected as the primary design |

**Tradeoff tension:** convenience of one universal surface versus preserving native/web idioms and Jini ownership. We share contracts, reducers and policy rules; we do not share DOM/native rendering.

**Quality attributes:** modularity high; testability high through memory fakes and conformance; portability high because `core/` never imports react-dom, react-native or Expo; security strong only when the server enforces policy; complexity medium; local-read performance low risk.

## Scope and existing paths

| Path | State | Role in this design |
|---|---|---|
| `appFiles`, `vueAppFiles`, `expoAppFiles` in `apps/shell/server/starter.ts` | Exist; legacy | Preserve. Adding a face must not rewrite these. Vue stays on `src/`. |
| `appFacesFiles`, `expoFacesFiles` | Exist; one face plus `core/` and `jenzi.json` | Target base. Web-only derives from `appFiles` and installs no Expo packages. |
| Both-face starter | Required by the approved spec, slices 2–3; not shown as a function in the supplied excerpt | Must land before Both acceptance. |
| `examples/linked-task-list/core/ports.ts` | Exists | Extend its `AppIntent`, `Navigator`, `KeyValueStorage` and `HttpClient` into typed foundation ports. |
| `apps/shell/server/composition/slices/app-backend.ts` | Exists; owner-only local React Admin over SQLite | Reuse its `SqliteOpener`/kernel pattern. It is **not** a public member API. |
| `@jini-ai/user-management/server` | Exists | Owner of authentication, sessions, members, roles and grants. Do not duplicate. |
| `@jini-ai/cms/forms` | Exists | Owner of form definition, submission validation and anonymous submission seams. |
| `@jini-ai/db/kernel`, `/sqlite`, `/postgres`, `/migrate` | Exist; drivers are optional peers | Server repository and migration bindings. |
| `@jini-ai/core/provider-registry` | Exists, frozen contract | Adapter registry for replaceable implementations. |
| `@jini-ai/rn-app-modules` | Design only; first reviewed work is notifications inbox/preferences | Keep its eleven-module catalog and packaging conventions. |

**Must land first:** the approved `web-mobile-both` starter and add-a-face slices; the `rn-app-modules` export map and first inbox/preferences module; a member-facing authenticated app backend API; `expo-linking`/`expo-sqlite` entries in the install plan when selected; and a server `db/migrate` binding in the app backend.

**Face preservation:** Web-only apps keep `appFacesFiles` with no Expo dependencies. Adding a phone face merges `expoFacesFiles` files and adds `"mobile"` to `jenzi.json`; it does not rewrite `web/` or `core/`. Mobile-only apps install no web runtime; adding a web face merges `appFacesFiles` and adds `"web"`. Both apps have both faces plugging into one `core/`.

## Package shape

Keep the reviewed eleven modules exactly: `/accounts`, `/notifications`, `/payments`, `/sync`, `/uploads`, `/messaging`, `/analytics`, `/moderation`, `/settings`, `/maps`, `/ai`.

Add **shared foundation entry-point families**, not a twelfth module: `/navigation`, `/forms`, `/permissions`, `/storage`, with platform/host/testing bindings such as `/navigation/expo`, `/navigation/web`, `/forms/web`, `/forms/expo`, `/permissions/client`, `/permissions/server`, `/storage/memory`, `/storage/expo-sqlite`, `/storage/web-indexeddb`, `/storage/server-sqlite`, `/storage/server-postgres`. `/sync` remains module 4 and owns replication; `/storage` owns local persistence.

Each entry exports its framework-free contract, wire DTOs where relevant, explicit platform bindings and testing fakes. No root barrel. Optional peers and explicit runtime metadata follow the design’s packaging rules. Per the stated Jini L5 injected-edge rule, the package consumes `@jini-ai/core` and `@jini-ai/protocol` directly; for `user-management`, `cms/forms` and `db/kernel` it defines ports and the host composes the adapters.

Install compatibility: every binding descriptor carries `{ id, runtime: 'expo' | 'web' | 'server', optionalPeer, capabilities, schemaVersion }`. The install planner adds only selected bindings; a Web-only app never receives Expo peers, and a module installed without its durable binding is recorded setup-pending rather than silently degraded.

## Slice 1 — Navigation and deep links

**Contracts in the package:** an app-supplied `RouteIntent` union, `RouteTable`, `DeepLinkError`, `RouteSource`, `Navigator` and `PendingRedirect`. The generated `core/` owns the app’s intent union; the package owns parsing and adapter conformance.

**Parsing:** allowlist scheme, host and path; enforce maximum length; decode once; reject duplicate or unknown parameters, embedded credentials, external `returnTo` URLs and non-http(s)/app schemes. IDs are opaque and pattern-checked. Parsing returns a typed result and never throws. Intent parameters are never authorization; they name resources the server must re-authorize.

**Redirects:** a redirect intent carries an internal target, expiry, single-use nonce and session binding. The server exchanges a short-lived code; no token is placed in the URL. On startup, an expired, replayed or unauthorized redirect goes to a safe home intent with a generic notice, and performs no data fetch.

**Adapters:** web uses the History API and `popstate`; Expo uses `expo-linking`, `BackHandler` and `AppState`. The adapter owns the back stack; core only describes intents. Cold start parses the initial URL before first render. Resume handles a changed URL once, revalidates pending redirects, and does not re-open the same link on every foreground. Android hardware back, iOS gestures and browser back all return to the previous intent, with a home fallback.

**Acceptance:** valid links parse to exact intents; malformed, oversized, duplicated or external links are typed rejections; expired/replayed/unauthorized redirects do not navigate; back works on both adapters; cold and warm starts are idempotent.

## Slice 2 — Forms and validation

**Contracts:** `FormValues`, typed `FieldError`, typed `FormError` (`validation`, `auth`, `conflict`, `rate_limit`, `transient`, `unknown`, `definitive`) and a form state machine (`idle → validating → submitting → succeeded | failed`). Field names come from the app schema.

**Source of truth:** client validation is immediate UX only. The authenticated server validates authoritatively. Where CMS forms is the owner, the server route uses `@jini-ai/cms/forms` `submitForm` and `validateSubmissionPayload`, including its honeypot and rate-limit key construction. Reuse its `/html`, `/sql` and `/express` adapters where the host already binds them. The deprecated `@jini-ai/cms-forms` package is not a new dependency; the successor is `@jini-ai/cms/forms`. For non-CMS app routes, the host uses the same typed error contract and package error normalization.

**Duplicate submit and retry:** one `requestId` per logical submit, persisted with offline queue entries. Controls disable while submitting. Retry is allowed only for `transient` and `unknown`, and reuses the same `requestId`; `unknown` is reconciled by request ID before resubmission. Validation, auth, conflict and definitive errors never auto-retry. The server dedupes by app, principal and request ID, and rejects conflicting payload reuse.

**UI and accessibility:** web uses the starter’s existing web primitives or Jini `@jini-ai/ui-kit/react` where the host provides it, with labels, `aria-invalid`, `aria-describedby`, an error summary in `role="alert"`, focus on the first invalid field, `aria-busy` while submitting and a polite live region for success. RN uses `@expo/ui` first, with `accessibilityLabel`, `accessibilityHint`, `accessibilityState`, `accessibilityLiveRegion`, focus refs, keyboard avoidance and adequate touch targets. Tovu/Jini-compatible patterns are followed as patterns only; no Tovu source is sent. Agent-facing forms may reuse `@jini-ai/ui/mcp-ui/surfaces` `buildFormSurface`.

**Acceptance:** double tap sends one request; transient retry keeps the key; validation does not retry; both faces show identical field errors and accessible states; server-invalid values preserve input; values survive a failed submit.

## Slice 3 — Permissions, roles and scope

**Contracts:** `Scope` (`appId`, `environment`, `accountId`/member), `Action`, `ResourceRef`, `Grant`, `PolicyDecision` (`allow`, `deny`, `step_up`) and `CapabilitySummary`.

**Source of truth:** the authenticated app backend. The server derives app and environment from authenticated host context, never from a request body, and resolves the principal and roles/grants through Jini `user-management` services. App-specific roles, if needed, live in the app database keyed to the Jini principal; they are not a second identity store. The pure policy evaluator may be shared with core for UI and tests, but the server loads the grants.

**No cross-app or cross-environment access:** every repository query is scoped by app, environment, account and resource. IDs are opaque. Cross-scope access returns not-found rather than revealing existence. Test and live origins, credentials, databases and callback endpoints stay distinct.

**Client display only:** the server returns a sanitized `CapabilitySummary`; the client uses it to hide or disable actions, never to authorize. A 403 is still possible for any action.

**Propagation:** responses carry a permission revision. On 401/403 or revision mismatch, the client invalidates the affected query and local cache, disables actions and revalidates; role revocation also causes queued mutations to be rejected and quarantined. Sign-out or account switch clears local partitions and pending work. Revalidate on foreground/resume and after any refusal; an optional capability watch may push changes.

**Important boundary:** Jenzi’s local App Admin is an owner-only, same-origin local React Admin (`app-backend.ts`). It is not a public member API. Member roles and live policy need a separate authenticated app backend capability before they can be declared production-ready. Until then, policy runs against fakes in CI and local development only.

**Acceptance:** the same resource ID under another app, environment or account returns 404; a revoked role returns 403 on the next request; the client removes the cached row and hides the action; no local Admin route is presented as member authentication.

## Slice 4 — Storage, migration and sync

**Ports:** extend `KeyValueStorage`; add `CollectionStore` (`get`, `list`, `put`, `delete`, `transaction`), `LocalMutationQueue`, and a `StorageAdapter` with `open`, `capabilities`, `schemaVersion`, `migrate`, `clearScope`, `close`.

**Bindings:** memory fake for CI; optional Expo SQLite for Expo apps needing durable/offline data; IndexedDB where appropriate for web; server SQLite or Postgres through the host’s `@jini-ai/db/kernel` and `db/migrate`. `app-backend.ts` already demonstrates the host-injected Node SQLite opener; the same kernel contract allows a Postgres swap. Server dependencies stay out of Expo/browser import graphs.

**Capability and replacement rule:** each adapter declares durability, transactions, indexing, encryption-at-rest, maximum value size and schema version. The registry follows the frozen `@jini-ai/core/provider-registry` shape: stable IDs, typed `ProviderResult` refusals and an effective capability summary after intersecting adapter, app policy and platform. Missing capability produces a typed refusal before a write and a visible disabled state, never a silent fallback. Durable queue entries pin the adapter ID, account and mode so a configuration change directs new work while existing work reconciles on its original adapter. Replacement uses logical schema versions and typed export/import, not opaque file copying; migrations run per adapter. If the new adapter lacks transactions, offline edits are disabled or use a recoverable intent log. If it lacks encryption at rest, sensitive collections remain server-only.

**Durable/offline behavior:** declare each collection `local-only`, `synced` or `server-only`. Local write and queue entry commit in one transaction where supported. The queue preserves order, mutation ID, request ID and base revision. Push/pull rechecks membership and row permissions; cursor expiry forces resnapshot; conflicts preserve pending edits for an explicit resolution; no automatic merge until app rules exist.

**Scope, cleanup and secrets:** partition local data by app, environment and account, with derived database names. Sign-out, account switch or access loss cancels the queue, closes the database and clears the partition. Session material stays in an HTTP-only cookie on web or secure device storage on Expo; credentials stay in app Secrets on the server. Deep links never carry tokens. Sensitive records are server-only unless an adapter can declare adequate protection and the owner approves offline caching.

**Acceptance:** one conformance suite passes on memory and isolated SQLite; IndexedDB passes in a browser job; restart preserves queued edits; account switch leaves zero rows; an adapter without transactions refuses offline mode; migration v1→v2 preserves records; swapping `kernel/sqlite` for `kernel/postgres` requires no app logic change.

## Two-face walkthrough (synthetic “Fieldnotes” app)

Files: `core/routes.ts` (intent union), `core/note-form.ts` (field names, schema, shared hook), `core/policy.ts` (actions/resources), `core/data/notes.ts` (collection declarations), `core/app/dependencies.ts`; `web/src/adapters.ts` and `mobile/src/adapters.ts`; `jenzi.json` with `faces: ["web", "mobile"]`.

1. Both faces render the same note form from `core/note-form.ts`; web uses its existing web primitives/Jini kit semantics, mobile uses `@expo/ui`. The reducer and typed field errors are identical.
2. Submitting stores one `requestId`; the button disables, a second tap sends nothing, and a transient failure retries the same key. A server validation error appears inline and in the error summary on both faces.
3. `fieldnotes://note/new?draftId=d1` parses to `{ name: 'note.edit', draftId: 'd1' }` and opens the editor on both faces. Back returns to the previous intent.
4. A crafted `fieldnotes://note/edit?noteId=other-account-note` parses structurally, but the server returns 404 before any row is cached; the UI shows “Not available.” A stale local row is rejected by policy and removed.
5. An expired or replayed auth redirect with `returnTo` is refused and lands on home with a notice; no token is accepted from the URL.
6. CI injects `createMemoryStorage()`; mobile injects Expo SQLite; web injects IndexedDB; the server initially injects `kernel/sqlite`, later `kernel/postgres`. `useNoteForm` and the repository are unchanged. Migrations run through the same typed schema on every adapter.

## Test and proof split

- **Fake CI (default):** pure tests for deep-link parsing, redirect expiry/replay, form transitions and retry classification, policy scope matrices, capability gating and sync conflicts; storage conformance on memory and in-memory Node SQLite (`openMemorySqliteKernel`); no Expo, IndexedDB native, credentials or network.
- **Bundled/native smoke:** web build and Metro bundle check for Android/iOS (reported as “bundle checked,” not device-tested); Expo Go or development-build launch for `expo-linking`, `expo-sqlite`, back navigation, keyboard/focus and accessibility; IndexedDB in a browser job; account-switch and offline-restart checks. Whether Expo SQLite needs a development build must be verified against Expo SDK 58 docs, not assumed.
- **Device/hosted staging:** physical-device universal links, role revocation while offline, a hosted staging Postgres backend, migration/restore, cross-account and cross-app denial. Requires owner approval and separate test credentials.

## Implementation order

1. Package contracts, memory fakes and conformance suite; no Jenzi changes.
2. Web adapters (History API, IndexedDB), form states and accessibility in the existing `appFacesFiles` Web starter; no Expo dependencies.
3. Permission projection and server policy in the local app backend with an injected member-session adapter; keep App Admin owner-only and make no public-member-API claim.
4. Expo adapters after the starter and add-a-face slices land and Expo SDK 58 compatibility is approved; add `expo-linking`/`expo-sqlite` only to apps selecting them.
5. Sync queue and server repositories on SQLite, then optional Postgres with migrations.
6. Server-side redirect exchange and a stable HTTPS origin.
7. Pilot `/notifications` inbox/preferences, then a second module, then the later module install flow.

## Owner decisions

- Where the member-facing app backend runs, and whether it extends `app-backend` or is a new host. The local App Admin is owner-only today.
- Whether Expo SQLite is opt-in per app or a default for Expo apps, and which collections may be cached offline.
- Whether any sensitive data may use IndexedDB/SQLite, given their at-rest capabilities.
- Sync conflict policy and retention.
- Deep-link scheme/domain and universal-link ownership.
- Whether app roles reuse Jini member roles/grants directly or add app-defined roles.
- Expo development-build/EAS location, which the approved spec already leaves open.

## Handoff

Next assignee: the Jenzi shell/starter maintainer with the `rn-app-modules` package owner, reviewed by the Jini `user-management`, `db` and `cms/forms` maintainers and an Expo reviewer for native dependencies. Carry these into the implementation outline as critical internal constraints: redirect replay/expiry, idempotent submission, offline queue ordering, and scoped authorization. No starter implementation should begin through OpenCode until the owner resolves the backend and offline-data decisions above.