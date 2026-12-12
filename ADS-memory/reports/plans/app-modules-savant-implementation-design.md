## 0. Stage confirmation

**Software Architect stage.** I read the supplied canonical `AI-Dev-Shop/agents/software-architect/skills.md` (v2.3.2, 2026-11-05) and confirm it loaded. Its base and conditional skill files are named there but are not included in the supplied evidence, so I apply the process guidance stated in `skills.md` itself (constitution gate, driver classification, pattern evaluation, boundary/contract ownership, testable design, critical-internal-constraint designation) without claiming to have read those referenced files.

**Read-only.** No files were written, no commands were run, nothing was published, and no test execution on the owner's Mac is proposed.

**Constitution Check: NOT PERFORMED.** `ADS-memory/governance/constitution.md` is not in the supplied evidence, so an article-by-article COMPLIES/EXCEPTION/N/A result would be invented. No exception is claimed. This is an incomplete gate, not a pass.

**ADR / implementation-outline / critical-internal-constraints artifacts:** not written. This response is the architecture decision content; the critical-constraint designations appear in §8 rather than a separate file.

---

## 1. Evidence discipline and decision summary

Tags used throughout:

- **[E]** supplied tracked evidence (text, manifest, code).
- **[E-sketch]** a contract sketch in the supplied design document; **not an implemented feature**.
- **[D]** an owner decision already stated.
- **[R]** architect recommendation for Gemini/Codex review.
- **[Q]** open product/owner question that genuinely blocks a slice.

| Item | Status |
|---|---|
| Package `@jini-ai/rn-app-modules` | **[D]** owner decision (2026-12-11), also in the supplied design |
| Packaging model = `@jini-ai/canvas` | **[D]** latest package rule |
| Eleven module subpaths, no root barrel | **[D]** |
| Modules must not import each other | **[D]** |
| Jini core/commerce/platform/providers/infra remain owners | **[D]** |
| Build order notifications → payments → accounts/uploads → AI | **[D]** |
| Branch `feat/rn-app-modules-notifications` | **[D]** owner context |
| First npm publish, production provider activation, hosted backend choice, real credentials | deferred **[Q]**; do not block design or packed-tarball verification |
| `react-native` as a runtime value recognised by guard/docs | required **[D]**; not yet present in the supplied runtime vocabulary **[E]** |
| Metro smoke on the packed artifact | required **[D]**; no such job exists in the supplied CI workflow **[E]** |
| Specific vendor/default policies | **[Q]** where the design leaves them open |

The supplied design text is treated as the combined 382ccac + 0ad0de5 state. I cannot attribute individual changes to either SHA from the supplied text, and I do not claim the sketches are implemented.

---

## 2. Architecture shape and package conventions

### 2.1 Package and export shape

**[R]** `packages/rn-app-modules/` in Jini, published as `@jini-ai/rn-app-modules`, with **no `"."` root export** (strictest reading of “no root barrel”). If tooling requires a root, it may be a domain marker with zero runtime imports, never a barrel. Every public path is module-scoped.

Source layout mirrors the export map:

```
packages/rn-app-modules/
  package.json
  README.md
  src/
    <module>/
      core/index.ts
      client/index.ts          # only where it ships
      server/index.ts          # only where it ships
      expo/index.ts            # only where it ships
      web/index.ts             # only where it ships
      testing/index.ts
      index.ts                 # thin React Native view, only where it ships
```

**[R]** Use exact export keys only, no wildcard families, so every entry path is individually reviewable and individually probed by the packed-tarball job. Pattern expansion already exists in `scripts/lib/packed-install-policy.ts` (`packedImportPaths`), but exact keys make the acceptance criteria unambiguous.

### 2.2 `jini` metadata conventions

Each package manifest declares, following `packages/canvas/package.json` **[E]**:

- `jini.entries` for **every** export subpath, both directions validated by the guard.
- `jini.optionalPeerEntries` mapping each peer to the exact entries that require it.
- `jini.optionalPeers` with the documented opt-in sentence naming the public import.
- `jini.isolation.forbidden` per entry or per entry runtime.

Planned runtime vocabulary:

| Entry kind | Runtime tag |
|---|---|
| `./<module>/core`, `./<module>/client`, `./<module>/testing` | `universal` |
| `./<module>` thin RN view | `react-native` |
| `./<module>/expo` | `react-native` |
| `./<module>/web` | `browser` |
| `./<module>/server` | `node` |

**[E]** `packages/README.md` currently documents `runtime` as `universal`, `node`, `browser`, or `desktop`; `react-native` is absent. **[R]** The guard, the runtime docs and the packed policy must add `react-native` as a first-class value; React Native must never be tagged `browser` or `universal`.

### 2.3 Shared isolation rules

**[R]** `isolation.forbidden` entries express the closure rules:

- Every `universal` graph forbids `react`, `react-dom`, `react-native`, `expo*`, Node built-ins (`node:*`), and server-domain packages.
- Every `react-native` view forbids `react-dom`, `node:*`, and server-domain packages.
- Every `server` entry forbids `react`, `react-dom`, `react-native`, `expo*`.
- Every `web` entry forbids `react-native`, `expo*`, `node:*`.
- Cross-module self-imports (`@jini-ai/rn-app-modules/<other>`) and relative imports from `src/<module>` to `src/<other>` are forbidden by a package-specific guard rule.

### 2.4 Peer plan (only entries that require them)

| Peer | Entries that require it |
|---|---|
| `react` | every `./<module>` RN view and every `./<module>/web` React surface |
| `react-dom` | `./<module>/web` React surfaces |
| `react-native` | `./<module>` and `./<module>/expo` |
| Expo SDK modules | `./<module>/expo` only; the concrete module set is confirmed in implementation. Evidence names only `expo-audio`, `expo-image-picker`, `expo-document-picker`, `expo-sqlite`, `expo-maps`, and `react-native-webrtc`. |
| `@jini-ai/ui` | only web/Admin surfaces that reuse UI kit components; not RN views |
| `kysely` | SQL-backed server/testing adapters only |
| `@jini-ai/commerce` | `./payments/server` |
| `@jini-ai/platform` | `./messaging/server`, `./uploads/server`, `./ai/server` |
| `@jini-ai/user-management` | `./accounts/server` |
| `@jini-ai/chat` | `./ai/core` and AI client surfaces |

**No React/RN peer is declared for a universal entry.** Host frameworks are peers, never dependencies.

---

## 3. Module dependency map (host composition only)

No module imports another, even relatively. “Depends on” below means **the host injects a narrow port**; a synthetic fixture may satisfy that port before the other module ships.

| Order | Module | Host-injected dependencies | Reasons |
|---|---|---|---|
| 1 | Notifications | subject scope; preference port (later `/settings`); email delivery port (later `/messaging`); block/status port (later `/moderation`) | First pilot needs only fixtures; later modules replace fixtures without changing notification imports |
| 2 | Payments | `/commerce` settlement; subject scope; approved runtime-rule port (later `/settings`); receipt-message port (later `/messaging`) | Real money must sit on commerce's ledger; no second ledger |
| 3 | Accounts | `/messaging` for reset/verification; subject ownership; deletion participant ports | Full identity arrives after pilots; earlier pilots use minimum scoped identity |
| 4 | Uploads | subject scope; quota/block port | Media IDs feed AI and evidence |
| 5 | Messaging | account challenge owner; mail owner in `@jini-ai/platform/mail`; settings policy port | Standalone purpose-based delivery after the email subset used by notifications |
| 6 | Settings | subject scope | General app scaffolds; notifications prefs can migrate from fixture |
| 7 | Sync | `@jini-ai/db/kernel`; subject scope | Local queue plus server change feed |
| 8 | Moderation | subject/roles; uploads evidence; messaging updates; settings policy | Blocks and cases span modules through host ports |
| 9 | Analytics | settings consent revision; subject scope | Consent before capture |
| 10 | Maps | settings preferences; app Secrets | Optional server geocoding/token |
| 11 | AI | accounts session; uploads media; moderation; settings; `@jini-ai/chat` core | Last because it consumes the most ports |

The order among 5–10 is **[R]**, driven by dependency; only Notifications first, Payments second, Accounts/Uploads next, and AI last are firm in the supplied design **[D]**. GDate remains paused and is not a dependency of any slice.

---

## 4. Cross-cutting contracts

### 4.1 App, environment and subject scope

**[R]** Every server entry resolves a scope from authenticated host context, never from client-supplied app or environment fields:

```ts
type AppScope = {
  appId: Id;
  environment: 'test' | 'live';
  subject: { memberId: Id; kind: 'member' | 'operator' | 'agent' };
  requestId?: Id;
};
```

Clients pass only resource IDs the server can authorize, plus an optional idempotency key. Test and live origins, credentials, job namespaces and vendor callbacks are distinct. A cross-app or cross-environment lookup returns a typed not-found/refusal before any side effect.

### 4.2 Provider capability metadata and defaults

**[E]** The supplied design and `packages/core/docs/provider-registry.md` define the model: stable provider IDs, compatible runtime and operations, typed capability limits, and required credential **slot names**. The server publishes a sanitized effective capability summary after intersecting declaration with installed adapters, app policy, environment, account readiness and platform.

**[R]** Each module declares its capabilities in `./<module>/core` (for example `NotificationChannelCapabilities`, `PaymentCapabilities`, `MapCapabilities`, `AiCapabilities`) and accepts a keyed registry at the server composition root. New seams use `@jini-ai/core/provider-registry`; existing domain registries stay with their owners. Commerce's payment registry remains commerce's own until the documented migration, which the provider-registry document explicitly says is **not done in this build** **[E]**.

Rules:

- A callable capability requires its adapter method at registration.
- A missing capability returns a typed refusal **before** side effects.
- A missing or disabled provider stays unavailable until configured.
- Selection is explicit per app, environment and purpose.
- Durable operations pin provider account and mode, so later configuration changes direct new work only.

**Defaults are not invented here.** The supplied design does not fix channel, provider or consent defaults. **[R]** Modules must read effective defaults from host settings/policy and expose them in the capability summary rather than hardcode product policy. Where a default is genuinely required to ship a slice, it is listed in §10 as an owner decision.

### 4.3 Secret custody

**[E]** App Secrets live in Jenzi's app-scoped secret store (`features/secrets`), displayed through a human-only Secret Card (`@jini-ai/ui/mcp-ui/secret-card`, currently unused in Jini **[E]**), with server resolution at the last responsible point.

- Test and live secrets are separate, least-privilege accounts.
- Secrets are never carried in model output, generated code, plug-in iframes, client bundles, CLI arguments, audit payloads or source control.
- Secret Card success reports metadata only.
- Public OAuth client IDs and short-lived artifacts (checkout redirect, upload capability, MapKit JS token) may be distributed.
- Vendor publishable client keys require an explicit owner decision with restrictions and separate quotas.

### 4.4 Permissions and card approval

**[E]** `@jini-ai/core/gated-mutations` implements `plan → confirm → execute` with bound, expiring, single-use approvals. The supplied `gateway.ts` proves the ordering: authorization, token state, fresh actor identity, scope/hash, atomic redemption, then mutation. Agent principals may never confirm (`AGENT_CANNOT_CONFIRM`).

**[R]** Per module:

- Payment and messaging effects initiated through Jenzi use a card; activation of a runtime rule that can produce them also uses a card.
- The card binds app, environment, actor, operation, target, approval revision and payload digest, and shows amount/currency/order or channel/template/destination.
- Execution re-reads fresh actor, provider readiness, policy, credential version, permissions and target preconditions. A changed plan needs a fresh card.
- The domain commits the durable operation and stable idempotency key before any provider call.
- Webhooks for notifications and payments reconcile an already authorized transaction; they never create a new charge or arbitrary message.
- Routine user-triggered checkout and transactional messages may use a versioned, narrowly scoped rule at activation **[Q]** (§10, Q3).

### 4.5 Idempotency, concurrency, storage, outbox and receipts

**[E]** Outbox delivery is at least once; `subscribeOutbox` supplies a stable key `outboxIdempotencyKey({workspaceId,eventId,handlerId})`, and `processOnce` records completion with the effect in one transaction or passes the key to a provider that dedupes. Without provider dedupe, the subscriber is at least once and must say so.

**[R]** Module rules:

- Dedupe external effects by stable `(appId, environment, eventId, subjectId, channel)` plus a provider idempotency key where supported.
- Append-only receipts record state transitions, not just success: `accepted → provider_ticket → provider_receipt → device_observed` for push, for example. The design explicitly requires distinguishing these.
- Revisions guard settings, sync, cases and preference writes; stale revisions refuse without writing.
- Ambiguous provider outcomes become `unknown` and are reconciled before redispatch, never blind-retried.
- Storage stays in the host's kernel/repositories. Each module owns only its projection/receipt tables and obtains a kernel through host injection.

---

## 5. Readiness tiers

| Tier | What is actually available | What it is not |
|---|---|---|
| **Fake preview** | `./<module>/testing` fixtures and in-memory adapters; no vendor transport; fake clock/IDs; deterministic outcomes. Available in Jenzi Preview when the module is installed with a fake binding. | Not a staging or production claim; not evidence that a provider works. |
| **Staging pilot** | Isolated deployed backend, vendor sandbox/test credentials in app Secrets, dedicated test devices/accounts, low quotas, separate test/live namespaces. | Not live-ready; no real money, no customer data, no broad rollout. |
| **Live-ready product contract** | Verified provider capabilities, signed settlement, receipts and reconciliation, approved runtime rules, retention/deletion policy, authenticated HTTPS backend and callback origin, least-privilege live Secrets, explicit owner activation. | “Configured” is not “enabled”; the owner still activates. |

Each module section states its first fake proof and the gates between tiers. No section claims a port or provider is available when it is only designed.

---

## 6. Minimum scoped member identity for earlier pilots

**[R]** Earlier pilots must not wait for the full `/accounts` module. Use one narrow host port:

```ts
type AppSubjectResolver = {
  resolve(request: Request): Promise<{ appId: Id; environment: 'test'|'live'; memberId: Id } | null>;
};
```

- The host implements it from an existing Jini member session (`@jini-ai/user-management` already owns sessions **[E]**) or the app's existing user IDs, as the design recommends.
- The resolver is app- and environment-aware: a member of app A is not a member of app B, and a test session is not a live session.
- When `/accounts` ships, it implements the same port; notification and other modules do not change.
- The port is **not implemented** by this design. The first fake preview supplies a synthetic resolver; the pilot supplies the Jini session binding.

No new identity store, password flow or session format is introduced by this package.

---

## 7. The eleven modules

Each section follows the same compact template. API names are the supplied design sketches **[E-sketch]**; they are contracts to review, not implemented exports.

---

### M1. Notifications — `/notifications` (design §2)

**Owner / reuse [E].** Jini settings owns per-user preferences; `@jini-ai/infra/events/outbox` owns durable scheduling with leases; `@jini-ai/platform/mail` (through the host's messaging port) owns mail templates, sender identity, capture and suppressions; Expo Push Service is the native provider. `@jini-ai/infra/events/outbox` and Tovu's worker binding are supplied evidence.

**Entries [R].**
`./notifications/core` universal contract and capabilities; `./notifications` thin RN inbox/preferences view; `./notifications/client` universal transport; `./notifications/server` node dispatch and receipts; `./notifications/expo` RN push registration binding; `./notifications/web` browser inbox/preferences; `./notifications/testing` synthetic fixtures.
Justification: both Expo and web client surfaces are named in the design; server dispatch is the module's main effect; testing is the only provider path in CI.

**Contract [E-sketch].** `NotificationChannel = 'in_app' | 'expo_push' | 'email'`; `NotificationPreferences`; `Notifications.notify({userId, templateId, variables, category, eventId, channels?})`, `registerDevice({installationId, expoToken})`, `unregisterDevice({installationId})`, `getPreferences()`, `setPreferences({value, expectedRevision})`, `listInbox({cursor?})`, `markRead({itemId})`.

**Storage / identity / capability.** Inbox projection, installation-to-user registration, dispatch records and receipts are app-scoped. Identity comes from `AppSubjectResolver`. Capabilities declare which channels and which push states an adapter can observe. Registration is separate from browser delivery. Preferences are read at enqueue and again at send time; account/block status is rechecked at dispatch.

**Failure semantics.** Dedupe by app + event + user + channel, then key push attempts per installation. Quiet hours are computed in the user's IANA zone across midnight and DST; external channels defer while the inbox item remains available. A stale token is disabled only when identified. A push service acknowledgment is not a device display. Transient, unknown and stale-token outcomes are distinct; unknown is reconciled, never blindly resent.

**Expo layering [R].** Keep three records distinct:
1. **Provider ticket** — Expo Push Service accepted the message (acknowledgment).
2. **Provider handoff receipt** — the receipt polled for that ticket (delivered/error).
3. **Device-observed result** — the OS/app reports receipt or open.
Only (3) is evidence the device displayed it.

**First fake proof.** One in-memory inbox and scripted push/email adapters with fake clock and explicit accepted/transient/unknown/stale-token outcomes. Verify quiet hours across midnight/DST, preference changes, duplicate events and retry without external traffic.

**Production release gates.** Expo project plus iOS/Android development builds on dedicated test devices, push tool and receipt polling; email via the messaging checks. No vendor traffic in ordinary CI.

---

### M2. Payments — `/payments` (design §3)

**Owner / reuse [E].** Jini commerce owns catalog and price mappings, `payOrder`, `Money`, provider records, payment/refund ledger, reconciliation, signed webhook intake and evidence-based settlement. The design records that the current Stripe adapter declares `refunds: "none"`; refunds are added in commerce when the adapter can return verified evidence. No second ledger or refund state machine is allowed.

**Entries [R].**
`./payments/core`; `./payments` RN checkout/status view; `./payments/client`; `./payments/server`; `./payments/expo` native store checkout/restore; `./payments/web` hosted checkout return/status; `./payments/testing`.
Justification: the design names hosted redirect and native checkout UI, plus the server verification path.

**Contract [E-sketch].** `PaymentCapabilities` (`oneTime`, `subscriptions`, `restore`, `refunds`, `receipts`); `Payments.capabilities({priceId})`, `startCheckout({priceId, requestId})`, `restorePurchases()`, `submitPurchaseProof({checkoutId?, proof})`, `readPurchase({purchaseId})`, `manageSubscription({subscriptionId})`, `requestRefund({purchaseId})`, `refund({purchaseId, amount?, requestId})`, `readReceipt({purchaseId})`.

**Storage / identity / capability.** Commerce's ledger is authoritative for settlement, refunds and entitlements. The app module stores only checkout intent, proof references and read projections. Provider routes resolve from trusted SKU metadata, platform, distribution channel and storefront. Unsupported provider operations are visibly unavailable and refused before side effects.

**Failure semantics.** Client shows pending until the server verifies. Duplicate purchase claims, late/out-of-order webhooks, chargebacks and revocations reconcile against provider truth. Store proofs bind to app, expected product and account before granting. `unknown` is held and reconciled. The server refund method is operator-only and approval-gated. Real money stays off until settlement and receipt are verified.

**First fake proof.** Scripted commerce provider at a real test-mode ledger boundary, fixture webhook verifier, no vendor transport. Script decline, ambiguous response, duplicate/late receipt, unsupported operation, refund and recurring events.

**Production release gates.** Stripe Sandbox for the one-time hosted Checkout slice; signed event settlement; server-approved checkout; verified receipt. Square sandbox, StoreKit sandbox and Play Billing Lab only when the app's products require them and the provider capabilities are verified. No live keys in the first slices.

---

### M3. Accounts — `/accounts` (design §1)

**Owner / reuse [E].** `@jini-ai/user-management/server` owns member identities, password auth, grants, sessions, linking and email proofs; `@jini-ai/oauth` owns authorization-code/state/PKCE/issuer/token validation; `/messaging` delivers reset/verification; app Secrets custody.

**Entries [R].**
`./accounts/core`; `./accounts` RN sign-in/session/deletion view; `./accounts/client`; `./accounts/server`; `./accounts/expo` secure device storage and native handoff; `./accounts/web` HTTP-only cookie session; `./accounts/testing`.
Justification: the design explicitly separates Expo secure storage from React web cookie sessions.

**Contract [E-sketch].** `SignIn` union (email/password, Google/Apple with platform); `Accounts.signIn`, `completeSignIn({flowId, callbackProof})`, `currentSession()`, `signOut()`, `requestPasswordReset({email})`, `resetPassword({proof, newPassword})`, `requestDeletion({reauthProof})`.

**Storage / identity / capability.** Member identity is the owner. The server owns session TTL, refresh and revocation; validates state, nonce, issuer and audience; links by stable issuer/subject and requires an existing session or verified proof for linking. Deletion begins by getting recent proof, preventing new sessions and revoking existing ones, then runs resumable module purge/anonymization with status. Provider capabilities: native authorization, browser redirect, token revocation; unconfigured methods are disabled.

**Failure semantics.** Typed auth outcomes; no account enumeration; replay and state mismatch refused; cross-app session not visible; deletion receipt plus status; incomplete deletion is resumable, not silently successful.

**First fake proof.** Jini fake login/identity ports behind a scripted adapter with injected clock, session expiry, revocation, replay rejection and deletion state.

**Production release gates.** Separate Google and Apple test app registrations and dedicated users; identity email capture; approved deletion/retention policy; store account-deletion requirements reviewed.

---

### M4. Uploads — `/uploads` (design §5)

**Owner / reuse [E].** `@jini-ai/core/object-store` owns the object-storage contract and keyed registry; CMS Media owns canonical media records, renditions, transforms, journaled cleanup and access binding; platform filesystem bindings stay native.

**Entries [R].**
`./uploads/core`; `./uploads` RN picker/progress view; `./uploads/client`; `./uploads/server`; `./uploads/expo` picker/camera; `./uploads/web` file input; `./uploads/testing`.
Justification: the design names Expo picker/camera and browser file input.

**Contract [E-sketch].** `Uploads.prepare({purpose, name, contentType, bytes, requestId})`, `upload({target, source})`, `complete({uploadId, checksum?})`, `status({uploadId})`, `open({mediaId, rendition?})`, `remove({mediaId, expectedRevision})`.

**Storage / identity / capability.** App upload session with short expiry, purpose, owner, expected size and opaque server-generated staging key. CMS Media is canonical. Private read proxy, short-lived upload URL and staged stream are used only where the bound store declares them. Atomic create-only put commits the canonical object.

**Failure semantics.** Verify actual bytes, declared size/type and checksum before commit. Expired capability, replay, content mismatch, cross-user read and stale deletion are refused. Expired/retried uploads clean staged bytes without deleting an attached asset.

**First fake proof.** In-memory object store and synthetic rendition generator with fixture hashes and stable URLs; script interrupted uploads, expired capabilities, replay, mismatched content, stale deletion and cross-user reads.

**Production release gates.** Isolated private staging bucket with test identities and cleanup; verify signing, CORS, object permissions and transforms.

---

### M5. Messaging — `/messaging` (design §6)

**Owner / reuse [E].** `@jini-ai/platform/mail` owns templates, sender verification, purpose/lane gates, capture, suppressions, activity and feedback; Jini outbox coordinates events; identity challenge services own reset/verification; `@jini-ai/integrations/credentialed-http` handles guarded vendor HTTP.

**Entries [R].**
`./messaging/core`; `./messaging` RN recovery/verification forms; `./messaging/client`; `./messaging/server`; `./messaging/web` browser forms; `./messaging/testing`.
No `./messaging/expo`: the design names no native messaging SDK, and forms are ordinary RN/web UI.

**Contract [E-sketch].** `TransactionalMessage` union (`password_reset`, `receipt`, `verification`, `notification`) and `Messaging.send({userId, message, eventId})`, `status({messageId})`.

**Storage / identity / capability.** Purpose-based server API shared by accounts, payments and notifications. One delivery key per app/event/channel. Templates declare purpose, channel, renderer data and locale. Provider feedback feeds suppression/readiness. Capture redacts sensitive data outside authorized test inspection.

**Failure semantics.** Public clients call recovery/verification flows, never a generic send route. The server resolves the destination from a verified address or approved enrollment challenge, prevents enumeration, rate-limits recipient and actor, and checks the approved template/rule at dispatch. Transient, ambiguous, suppressed and duplicate-callback outcomes are distinct.

**First fake proof.** Jini mail capture plus a scripted network-free SMS adapter; include transient failure, ambiguous outcome, suppression and duplicate callback.

**Production release gates.** SES mailbox simulator or local SMTP sink; Twilio test credentials and documented mock numbers; verified internal recipients only in separately approved live-path checks.

---

### M6. Settings — `/settings` (design §9)

**Owner / reuse [E].** `@jini-ai/core/settings` is the ledger owner, with the `cms/settings` compatibility export and CMS settings HTTP/resumable events routes. Tovu's composition is the supplied reference.

**Entries [R].**
`./settings/core`; `./settings` RN settings screen; `./settings/client`; `./settings/server`; `./settings/expo` foreground catch-up; `./settings/web` subscribe; `./settings/testing`.
Justification: the design names Expo catch-up and web subscription.

**Contract [E-sketch].** `SettingScope = 'app' | 'user'`; `Settings.getEffective({key})`, `set({key, scope, value, expectedRevision})`, `clear({key, scope, expectedRevision})`, `watch({cursor?, onChange})`.

**Storage / identity / capability.** App ID maps through the host's scoped ledger. Effective resolution is user override → app value → definition default; an app-wide kill switch overrides user enablement. Provider credentials stay in Secrets; only allowlisted effective values reach regular clients.

**Failure semantics.** Revision races refuse without writing; app writes require administrator authority; security-critical switches are always enforced server-side; watch resumes from a cursor.

**First fake proof.** Memory ledger with deterministic revision races, override/clear semantics and a resumable feed; two users and two apps to verify scoping and invalidation.

**Production release gates.** Same isolated DB as the test app; live invalidation check with two users and two apps.

---

### M7. Sync — `/sync` (design §4)

**Owner / reuse [E].** `@jini-ai/db/kernel` owns transactions and migrations; CMS Entries owns CMS-backed collections; CMS/Jini outbox owns domain events; `@jini-ai/capability-providers` supplies the generic DB/realtime seams where their narrower contracts fit. App sync owns the replication protocol.

**Entries [R].**
`./sync/core`; `./sync/client`; `./sync/server`; `./sync/expo` SQLite local adapter; `./sync/web` IndexedDB adapter; `./sync/testing`.
No `./sync` RN view: the supplied design names no sync UI, only client state and status.

**Contract [E-sketch].** `DataSync<T>.get`, `write(LocalWrite<T>)`, `push({mutations})`, `pull({cursor?})`, `syncNow()`; `LocalWrite`, `LocalWriteStatus`, `SyncWriteResult`, `ChangePage`, `SyncStatus`.

**Storage / identity / capability.** Per-user persistent local mutation queue; resumable ordered server change feed with scoped cursors, tombstones and resnapshot after expiry. Local data is partitioned by app and account and cleared when access ends. Only expressly declared collections sync; sensitive records can be server-only.

**Failure semantics.** Local write and queue entry commit in one transaction. Server accepts the record, mutation result and ordered change atomically. Dedupe by mutation ID; reject conflicting payload reuse; revision conflicts preserve pending edits; permission loss invalidates affected cached scope.

**First fake proof.** Two memory replicas with deterministic revision/cursor progression and scripted disconnect, duplicate submission, conflict, tombstone and stale cursor.

**Production release gates.** Local Expo SQLite and browser IndexedDB against an isolated host DB, including restart and signed-out/account-switch behavior.

---

### M8. Moderation — `/moderation` (design §8)

**Owner / reuse [E].** `@jini-ai/user-management` owns principals, roles and grants; Jini Admin owns the host-injected shell; CMS comments own comment moderation/audit primitives; outbox, messaging and uploads provide follow-up, updates and evidence.

**Entries [R].**
`./moderation/core`; `./moderation` RN block/report/support view; `./moderation/client`; `./moderation/server`; `./moderation/web` member-facing status plus host Admin surfaces; `./moderation/testing`.
Justification: the design names Expo/Web member actions and a protected React Admin staff view; the staff shell itself remains Jini Admin.

**Contract [E-sketch].** `Moderation.setBlock`, `fileReport`, `openSupportTicket`, `readOwnCase`, `listQueue`, `resolveCase`.

**Storage / identity / capability.** First-party case repository with revisioned audit; block edges enforced across module interactions; staff/member roles authorize each action; evidence is filtered by role; an external support desk adapter is optional and keeps a durable ticket link.

**Failure semantics.** Optimistic conflicts refuse; unauthorized staff actions refuse; personal blocking, content-moderator action and account suspension are distinct; approved destructive actions check revisions.

**First fake proof.** In-memory case/block store with staff/member roles, optimistic conflicts and masked evidence.

**Production release gates.** Deployed staff flow on an isolated app DB with fixture accounts; optional support provider only in a dedicated nonproduction workspace.

---

### M9. Analytics — `/analytics` (design §7)

**Owner / reuse [E].** `@jini-ai/analytics` owns product-event catalog projection and guards; the PostHog provider exists; `@jini-ai/cookie-consent` owns browser consent; `@jini-ai/diagnostics` owns redaction.

**Entries [R].**
`./analytics/core`; `./analytics/client`; `./analytics/server`; `./analytics/expo` consent and crash adapter; `./analytics/web` consent observation; `./analytics/testing`.
No `./analytics` RN view: no analytics UI is named.

**Contract [E-sketch].** `Analytics<Events>.track({eventId, name, properties})`, `captureError({error, screen?, handled})`.

**Storage / identity / capability.** Product events, native crashes and source-map/release support are declared separately; an app may enable analytics and crash sinks independently. Expo reads the server consent revision; web observes Jini consent including privacy signals. Clients submit only declared properties with scoped IDs.

**Failure semantics.** Server revalidates consent/allowlists, dedupes forwarded events, enforces retention/export scope and keeps release metadata. Consent withdrawal clears pending telemetry and disables capture.

**First fake proof.** In-memory event and crash collectors with scripted failure and consent revocation while dispatch is pending.

**Production release gates.** Separate PostHog and Sentry staging projects; synthetic events; debug releases; verify both rejected sensitive properties and symbolication of a known stack.

---

### M10. Maps — `/maps` (design §10)

**Owner / reuse [E].** Settings owns provider/privacy preferences; the core registry owns map adapters; integrations credentialed HTTP covers approved mapping APIs; Secrets hold signing/geocoding credentials; All-GDate's `SafeMapView` is the supplied load/error-state reference.

**Entries [R].**
`./maps/core`; `./maps` RN map view; `./maps/client`; `./maps/server`; `./maps/expo` native map/location; `./maps/web` browser map; `./maps/testing`.
Justification: Apple/Google native and web map bindings are explicitly different, and location permission is native.

**Contract [E-sketch].** `Maps.capabilities()`, `requestLocation({accuracy})`, `geocode({query, regionHint?})`, `openDirections({destination})`; `MapViewProps { viewport, markers, onMarkerPress? }`.

**Storage / identity / capability.** Capabilities declare embedded view, supported OS versions, geocoding, directions handoff and provider. MapKit JS uses a server-signed, short-lived, origin-restricted token. Google publishable SDK keys are restricted by app/origin and permitted APIs only if the owner approves distribution. No raw precise location is retained unless a feature explicitly requires it.

**Failure semantics.** Foreground permission only; denied, inaccurate and unavailable states render with manual address input; geocoding validates bounds and rate-limits; background tracking is out of scope.

**First fake proof.** Static map view and fixed location/geocode results with no tile requests; script denied, inaccurate and unavailable outcomes.

**Production release gates.** iOS/Android dev builds and a staging web origin with separate restricted credentials, low quotas and synthetic coordinates.

---

### M11. AI agents — `/ai` (design §11)

**Owner / reuse [E].** `@jini-ai/chat/core` owns `ChatTransport`, transcript projection and stream events; `@jini-ai/chat/react` provides web `useRunStream`; `@jini-ai/protocol` owns `RunEvent` and `ApiError`; `@jini-ai/agent-runtime/providers/tool-turn` runs streamed text, inline images and the injected tool loop; the separate model broker relays native text/vision SSE.

**Entries [R].**
`./ai/core`; `./ai` RN chat/push-to-talk view; `./ai/client` hooks (`useAiSession`, `useAiVoice`); `./ai/server`; `./ai/expo` audio/recorder/pickers; `./ai/web` WebRTC/AudioWorklet; `./ai/testing`.
Justification: native and web audio paths are explicitly different, and server-owned quotas/moderation cannot live in a client.

**Contract [E-sketch].** `AiMode = 'chat' | 'push_to_talk' | 'live_voice'`; `Ai.capabilities()`, `openSession({agentId, mode, requestId})`, `submitTurn({sessionId, turnId, text?, mediaIds?, output})`, `watch(...)`, `openVoice({sessionId, consentRevision})`, `interrupt({sessionId, responseId, playedMs?})`, `closeSession({sessionId})`.

**Storage / identity / capability.** Compose keyed registries for text/vision, speech-to-speech, speech recognition and synthesis. Declare per adapter/model/transport/platform: input MIME/size/duration, output modalities, captions, turn detection, interruption, session controls and usage reporting. Pin provider, model and agent revision for the session; fallback requires app policy and consent before moving content to another provider; unsupported input/output returns typed unavailable. Where history is enabled, bind the chat store to a server-resolved app/environment scope and account owner.

**Media and docs.** Text/image providers start with Anthropic, OpenAI and Gemini through existing Jini adapters. PDF/video paths need adapter work; the design explicitly says native video for Claude was not verified. Bounded document text/page images or sampled video frames plus an optional transcript are allowed, and the agent must be told which representation it received.

**Voice.** OpenAI Realtime (WebRTC client or server WebSocket) or Gemini Live; composed pipeline with Deepgram STT, the text/tool adapter and ElevenLabs TTS. Normalize interruption/turn events and expose only controls the adapter can enforce. On barge-in: stop playback immediately, clear queued audio, cancel the response and reconcile heard audio/captions using provider truncation; drop late frames by response ID. Release the mic on disconnect, backgrounding or permission loss. Reconnect text by cursor; start a fresh voice connection when the provider cannot resume. Replay of mic frames is disabled.

- **Expo Go:** chat, `/uploads` pickers, foreground push-to-talk with `expo-audio` (record/stop/upload/submit) and playback of a server clip. Full-duplex echo handling, low-latency streamed playback and barge-in in Expo Go are **unverified** and disabled in that binding.
- **Development build:** full-duplex via `react-native-webrtc` or a native relayed-PCM module; publish native modules in the install plan and rebuild.
- **Web:** `getUserMedia` on a secure origin, playback unlocked from a gesture, WebRTC track or AudioWorklet; offer recorded PTT or text when denied.

**Server and tool controls.** `/ai/server` binds authenticated routes and owns app Secrets. Every turn, media reference, voice connection, resume and tool call is scoped to the account session. Proxy by default; mint short-lived narrowly scoped vendor credentials only after admission and only when the server can enforce policy, meter usage and end the session. OpenAI Realtime client secrets can be reused until expiry and session configuration can be overridden from the connection; use server-mediated WebRTC or a relay where that prevents enforcement. Gemini Live documents single-use tokens. Long-lived keys stay server-side; session credentials stay in memory, out of routes and logs. No vendor sessions were run for this design.

An agent is a versioned set of app-defined instructions and app-owned tools. The server executor enforces a session-scoped allowlist, argument validation, current account authorization and idempotency for effects. The deployed service gets only app-scoped data, Secrets and tool registrations. Jenzi's builder registry, project files, shell and builder MCP bindings stay outside that boundary. The interview coach starts with **zero effectful tools**.

**Quotas and moderation.** Atomically reserve per-user/per-app spend and concurrency before egress; dedupe by session/turn; rate-limit opens, turns, attachments and streamed bytes; bound context, output, thinking where enforceable, tool calls, audio minutes and duration; meter, stop at the limit or on revocation, reconcile usage and hold ambiguous spend pending reconciliation. Local estimates are not vendor bills. `/moderation` handles suspensions, input checks, output policy, reports and staff cases with scoped evidence. Gate text, files and completed recorded turns before forwarding. Live voice must declare which modes can gate playback and which can only observe, interrupt and report; require a gated mode where review before playback is required; deny new work when required enforcement is unavailable.

**Privacy and consent.** Explicit capture consent before the mic, a separate opt-in before retaining recordings, consent revision stored with the account/session and processing stopped on withdrawal. Mic-live indicator and stop/mute. Default raw live audio and generated voice to transient processing; stored PTT clips, uploads and derived files get short purpose-bound expiry; saved transcripts/images/video need an explicit retention policy. Coordinate deletion with `/accounts` and `/uploads`, remove derived copies and vendor files where supported, and disclose residual vendor retention before enablement. Keep minors out of the initial voice/media pilot **[Q]**.

**First fake proof.** `./ai/testing` scripted provider, synthetic mic/playback frames, fake clock and deterministic usage. Exercise duplicate turn delivery, partial/final transcripts, barge-in with late audio, disconnect, expired credential, cap enforcement, cross-user media denial, moderation and prompt-injection refusal.

**Production release gates.** Opt-in staging eval with synthetic interview answers and a résumé containing an embedded instruction, run in a web browser and an Expo development build. Check one relevant question at a time, no stale audio after barge-in, résumé facts used as context, file instructions ignored, grounded text/speech feedback. Record time-to-first-audio, interruption-to-silence and spend per session against agreed thresholds; physical-device audio checks; verify vendor controls and retention for each selected provider.

---

## 8. Critical internal constraints

These are **[R]** designations, not a separate artifact file. Each is a load-bearing invariant for downstream implementation.

| Unit | Plausible wrong implementation | Broken property | Required constraint | Verification surface |
|---|---|---|---|---|
| `notifications.dispatch` | Send again on every worker retry | One external effect per app/event/user/channel | Stable dedupe key + provider idempotency + receipt state machine; unknown reconciles before resend | Duplicate replay, crash-between-effect-and-ack, stale token tests |
| `payments.settlement` | Grant entitlement from a client proof or duplicate webhook | Only commerce's verified settlement grants | Server verifies proof/signature with raw bytes and exact callback URL; binds app/account/product; commerce ledger is authoritative; no second ledger | Forged, duplicate, late/out-of-order, revoked proof tests |
| `sync.push` | Apply the server mutation before the local queue is acknowledged | Local queue and record stay atomic; server change order stays total | One local transaction for record+queue; one server transaction for record+result+change; mutation-ID dedupe; revision conflict | Duplicate submission, conflicting payload reuse, stale cursor, resnapshot |
| `uploads.complete` | Trust declared MIME/size or reuse a staging key | Canonical object exists only after verified bytes | Opaque scoped staging key; verify bytes/size/checksum; atomic create-only commit; staged GC never deletes attached assets | Mismatch, replay, expired capability, cross-user read, cleanup |
| `ai.quota` | Check the cap, then call the provider | No egress beyond the reserved hard cap | Atomic reserve before egress; meter against reservation; stop at limit/revocation; hold ambiguous spend for bounded reconciliation | Cap, concurrency, duplicate turn, ambiguous spend tests |

Additional binding constraints: agent principals cannot confirm gated mutations **[E gateway.ts]**; webhooks can reconcile but cannot create a new charge or arbitrary message **[R from design]**; universal graphs never load React/RN **[D]**.

---

## 9. Slice plan

Every slice is independently reviewable. “CI” means the Jini repository pipeline; no slice proposes running tests on the owner's Mac. The package test job is added to CI **[R]** because the supplied workflow does not run this package.

### S0 — Packaging foundation (no product behavior)

- **Package:** create `packages/rn-app-modules/package.json` with exact entries for the S1 subpaths only, `jini.entries`, `optionalPeerEntries`, `optionalPeers`, `isolation.forbidden`; no `"."` barrel.
- **Jini guard/docs:** add `react-native` to the runtime vocabulary and guard validation (`packages/README.md`, guard implementation) **[R]**. Bidirectional `entries` validation must reject a stale or missing key.
- **Packed policy:** extend `scripts/lib/packed-install-policy.ts` so `react-native`-tagged entries are resolved/checked as host-native assets rather than imported in Node **[R]**. Existing Node probes for universal/node/browser entries are unchanged and must not be relaxed.
- **Metro:** add a CI job that installs the actual packed tarball into the pinned Expo linked starter (if available) or an equivalent host-owned Expo fixture, bundles `./notifications`, and asserts RN resolution with host React/RN **[R]**. Passing Node probes for the universal core is **not** a native smoke and must not be reported as one.
- **Exact CI outcomes:** `pnpm guard:drift` passes with the new metadata; `pnpm -r run build` builds the package; `pnpm check:packed-install` probes every non-type export from the tarball; the Metro job succeeds for the RN entry; `scripts/__tests__/optional-peer-contract.test.ts` and `plugin-package-gates.test.ts` remain green.
- **Gates:** no vendor credentials or network calls.

### S1 — Notifications inbox/preferences (first product slice)

- **Package:** `./notifications/core`, `./notifications/testing`, `./notifications` RN view. The view renders inbox and preferences against injected ports; no vendor SDK.
- **Jenzi:** install plan adds one pinned package only where imported; Preview binds the fake; module recorded “installed, setup pending”; no Secrets yet. Activation surface remains the existing App Modules plug-in record.
- **Exact tests (`src/notifications/__tests__/inbox-preferences.test.ts`):**
  - `notify` twice with the same `eventId` → one inbox item and one receipt per channel.
  - `markRead` twice → item read once, no error.
  - `setPreferences` with stale revision → revision-conflict refusal, no write.
  - Quiet hours spanning midnight and a DST transition → external channels deferred, inbox item still created.
  - App B reading an App A item → not-found refusal, no existence leak.
  - Test-scope call cannot read a live installation.
  - Unknown push outcome is not retried blindly.
- **Acceptance:** universal core has no React/RN; packed probes cover core/testing; Metro bundles the thin view; Preview shows the fake inbox and preferences.

### S2 — Expo push delivery

- **Package:** `./notifications/expo`, `./notifications/client`, `./notifications/server` push binding.
- **Exact tests:** provider ticket recorded separately from receipt and device-observed result; accepted → receipt polled → device callback; stale token disabled; receipt error reconciles without resend; duplicate ticket not resent; logout/account change unbinds installation; cross-app token registration refused.
- **Jenzi:** Secret Card for Expo credentials (human-only), app/environment scoped; activation holds until credentials and native rebuild are ready.
- **Gates:** separate Expo project, development builds, dedicated test devices; outside ordinary CI. This is a staging pilot, not live-ready.

### S3 — Email delivery through the host port

- **Package:** `./notifications/server` consumes an injected email port; the host implements it with Jini mail. Full `./messaging` is not required.
- **Exact tests:** mail capture only; duplicate event → one email; suppression honored; unknown outcome reconciled; preferences rechecked at send; no token/code/body in logs.
- **Gates:** local SMTP sink or SES mailbox simulator; no live recipients.

### S4 — One-time hosted Stripe payments

- **Package:** `./payments/core`, `./payments/testing`, `./payments`, `./payments/client`, `./payments/server`, `./payments/web`; native `./payments/expo` only when the product requires store billing.
- **Exact tests:** unsupported capability refused before side effects; checkout stays pending until verified; duplicate and late webhooks reconcile; signature verified with raw bytes and exact URL; purchase proof bound to account/product; cross-account proof refused; refund is operator-only and approval-gated; real-money mode cannot be reached by configuration in the slice.
- **Jenzi:** provider choice card; Secret Card for Stripe test credentials; runtime rule approval card only when the owner approves routine checkout **[Q]**.
- **Gates:** Stripe Sandbox, signed settlement, verified receipt, no live keys. This is a staging pilot.

### S5 — Accounts and uploads

- **Package:** `./accounts/*` and `./uploads/*` as listed.
- **Exact tests:** session expiry/revocation/replay; cross-app session denied; deletion revokes and resumes; upload interruption/expiry/replay/mismatch/cross-user read/stale deletion; checksum verified before commit.
- **Jenzi:** full install plan, Secrets for test providers, Preview fake remains available while backend provisioning is pending.
- **Gates:** isolated private staging bucket; separate Google/Apple test registrations; approved retention/deletion policy **[Q]**.

### S6 — Standalone messaging

- **Package:** `./messaging/*`.
- **Exact tests:** transient/ambiguous/suppression/duplicate callback; no generic send route; enumeration-resistant recovery; rate limits.
- **Gates:** SES simulator/local sink; Twilio test credentials.

### S7 — Settings

- **Package:** `./settings/*`.
- **Exact tests:** revision races, override/clear, resumable feed, two apps/two users scoping, kill switch overrides user.
- **Gates:** isolated DB; live invalidation.

### S8 — Sync

- **Package:** `./sync/*`.
- **Exact tests:** duplicate submission, conflicting payload reuse, conflict, tombstone, stale cursor resnapshot, restart, signed-out/account switch.
- **Gates:** isolated host DB; Expo SQLite and IndexedDB checks on staging devices/browsers.

### S9 — Moderation

- **Package:** `./moderation/*`.
- **Exact tests:** staff/member authorization, optimistic conflict, masked evidence, block enforcement, external ticket durable link.
- **Gates:** isolated app DB and fixture accounts; nonproduction support workspace only if a provider is enabled.

### S10 — Analytics

- **Package:** `./analytics/*`.
- **Exact tests:** consent revocation clears pending; sensitive properties rejected; duplicate forwarded event deduped; crash symbolication.
- **Gates:** separate PostHog/Sentry staging projects and debug releases.

### S11 — Maps

- **Package:** `./maps/*`.
- **Exact tests:** denied/inaccurate/unavailable states; no tile requests in fake; bounds and rate limits; no raw precise retention; cross-origin token refusal.
- **Gates:** iOS/Android dev builds and staging web origin with separate restricted credentials and low quotas.

### S12 — AI

- **Package:** `./ai/*`.
- **Exact tests:** duplicate turn, partial/final transcript, barge-in with late audio, disconnect, expired credential, cap enforcement, cross-user media denial, moderation, prompt-injection refusal.
- **Gates:** no vendor sessions yet; staging eval on web and Expo development build with synthetic content; agreed latency/spend thresholds; physical-device audio checks; age/retention/tool decisions **[Q]**.

---

## 10. Remaining owner decisions that genuinely block slices

Only decisions the supplied design itself leaves open and that a slice cannot safely defer are listed.

| ID | Decision | Blocks |
|---|---|---|
| Q1 | First pilot app, first platform, and whether it sells physical services, digital access, or both | S4 product/price mapping; S2 device matrix prioritization |
| Q2 | Where Jenzi provisions the first hosted app backend (durable DB, workers, authenticated API, callback origin, Secrets binding) | Any staging pilot beyond fake preview: S2 receipts, S3 email, S4 payments, S5+ |
| Q3 | Whether the owner approves tightly scoped runtime rules for routine user-triggered checkout and transactional messages at activation, with per-action cards for agent/operator sends/charges/refunds | S3/S4 live-path approval; not fake tests |
| Q4 | Providers after Expo push and Stripe; whether restricted publishable client keys may be distributed | S4 native store billing; S11 maps; S12 voice provider choice |
| Q5 | Retention and deletion policy for purchase history, moderation evidence, support cases, transcripts and recordings | S5 accounts/uploads; S9 moderation; S12 AI |
| Q6 | Interview-coach voice mode first (Expo Go PTT, web live voice, or dev-build live voice), provider accounts/regions and per-user/app spend limits | S12 voice |
| Q7 | AI attachment formats, recording/transcript retention, age groups, moderation rules and app-owned tools | S12 live AI |

**Deferred, not blocking:** first npm publish, production provider activation, hosted backend vendor choice beyond Q2, real credentials, and any policy default that can be read from host settings at implementation. The packed tarball is sufficient for S0–S1 without publishing.

---

## 11. Handoff appendix

**Inputs.** Supplied design `ADS-memory/reports/plans/app-modules-design.md` (382ccac + 0ad0de5 text), `AI-Dev-Shop/agents/software-architect/skills.md`, Jini `packages/README.md`, `CAPABILITIES.md`, canvas and commerce manifests, `packages/core/docs/provider-registry.md`, `packages/core/src/gated-mutations/gateway.ts`, `packages/infra/src/events/outbox/README.md`, `packages/platform/src/mail/README.md`, `packages/user-management/package.json`, `.github/workflows/ci.yml`, `scripts/lib/packed-install-policy.ts`, Jenzi `features/plugins/src/manifest.ts` and `apps/shell/server/composition/slices/app-backend.ts`.

**Outputs.** This response only: package/export conventions, eleven module contracts, host-port dependency map, cross-cutting scope/secret/approval/idempotency rules, readiness tiers, minimum identity port, five critical constraints, S0–S12 acceptance criteria, and blocker list. No files, code, commands, publications or vendor calls.

**Risks.**
1. `react-native` is not yet in the Jini runtime vocabulary or packed policy; without S0 changes, RN entries would be probed as Node modules and fail or, worse, pass a misleading Node check.
2. Metro may resolve source instead of the packed artifact; the S0 Metro job must install the tarball.
3. Duplicate notification or payment effects on retry; the receipt state machine and commerce settlement binding are the mitigations.
4. Provider limitations may be presented as available features; capability summaries and typed refusals are the mitigation.
5. No hosted authenticated backend exists in evidence; staging and live tiers remain blocked on Q2.
6. Secret leakage through client bundles, logs or model output; the custody rules in §4.3 are the mitigation.
7. AI audio latency, echo, barge-in, quota and moderation are unverified on physical devices; the design says so explicitly.
8. The constitution was not supplied, so the constitution gate is incomplete.

**Expected next assignee.** Independent review by **Gemini 4 Neon** and **Codex** against this design. After review, **Savant through OpenCode** may implement S0–S1. For later slices, the supplied design's suggested owners apply: the Jenzi shell/app-backend maintainer for the notification pilot, the Jini commerce maintainer for payment-provider and ledger extensions, and the app-backend maintainer for `/ai` after its dependencies. The owner decides when the first npm publish or production activation happens.