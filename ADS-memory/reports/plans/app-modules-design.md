# Reusable app modules for Jenzi

**Recommendation.** Publish one Jini package, `@jini-ai/rn-app-modules`, with eleven module subpaths. Build
notifications first and payments second. Start with the in-app inbox and Expo push, then add email through
Jini's existing mail service. Start payments with the existing Stripe hosted Checkout integration and extend
Jini commerce as each later provider or operation requires.

## Package, runtimes and provider selection

Owner decision (2026-12-11): the package is `@jini-ai/rn-app-modules`. "RN" (React Native) keeps it from being tied to Expo: some subpaths use Expo SDKs and others do not. It also avoids a clash with Expo's own "Expo Modules API" (`expo-modules-core`). The same package covers Expo, React web and Node server use.
[Expo Modules API overview](https://docs.expo.dev/modules/overview/)

| Subpath | Client responsibilities | Server responsibilities |
| --- | --- | --- |
| `/accounts` | Sign-in, session UI and deletion | Verify identity, issue and revoke sessions, coordinate deletion |
| `/notifications` | Device enrollment, inbox and preferences | Schedule and deliver to the user's eligible channels |
| `/payments` | Start checkout, handle next action, show verified status | Catalog pricing, provider verification, ledger, refunds and entitlements |
| `/sync` | Local storage, writes while offline and catch-up | Authenticated mutation and change feed |
| `/uploads` | File selection, upload and progress | Validate, store, generate renditions and control reads |
| `/messaging` | Account recovery and verification forms | Delivery, feedback, rate limits and suppression |
| `/analytics` | Consented events and crash capture | Validate, redact and forward telemetry |
| `/moderation` | Block, report, request support and staff UI | Enforce blocks and process cases |
| `/settings` | Effective settings, subscriptions to changes | Definitions, authorization, revisions and audit |
| `/maps` | Permission, display and markers | Optional geocoding and short-lived map authorization |
| `/ai` | Chat, attachments, push-to-talk and live voice | App-agent execution, session authorization, quotas and moderation |

Each `/<module>` exports its framework-free TypeScript contract and wire DTOs. Use explicit `/<module>/client`
for shared client transport, `/<module>/expo` and `/<module>/web` for platform bindings where useful,
`/<module>/server` for Node composition, and `/<module>/testing` for fakes. Follow Jini integrations' explicit
exports and optional dependency pattern. Give native SDKs and vendor clients opt-in entry points or optional
peers, and keep server dependencies and credentials outside the Expo and browser import graphs. Keep the package
root free of a barrel that imports all modules. Follow Jini’s ESM and explicit runtime metadata conventions for
the export map. Expo configuration plugins are build-time entry points distinct from Jenzi plug-ins.
[Jini integrations packaging](../../../../Jini/packages/integrations/README.md)

Each module exposes one app-facing contract. A client or server binding exposes its role's slice of that
contract. Compose a keyed registry per provider seam, using `createObjectStoreRegistry` as the pattern and
`@jini-ai/core/provider-registry` for new seams. Wrap existing domain registries such as commerce, OAuth, mail
and object storage with a capability projection. Keep each as the owner of its provider implementations and IDs.
Use the existing trusted contribution path for reviewed provider plug-ins. These can live in Jini's shared
`@jini-ai/provider-plugins` catalog, with the reusable app API and bindings still shipped as one new package.
[Provider registry contract](../../../../Jini/packages/core/docs/provider-registry.md) ·
[Object-store registry](../../../../Jini/packages/core/src/object-store.ts) ·
[Jini Agent Plugins](../../../../Jini/packages/agent-plugins/README.md)

The provider catalog declares stable IDs, compatible runtime and operations, typed capability limits, and
required credential **slot names**. The server publishes a sanitized effective capability summary after
intersecting the declaration with installed adapters, app policy, environment, account readiness and platform.
For example, Apple IAP can expose a client refund request and refund status while omitting server refunds. A
callable capability requires its adapter method at registration. A request for a missing capability returns a
typed refusal before side effects. A missing or disabled provider stays unavailable until configured. Select
providers explicitly per app, environment, and purpose, with channel- or platform-specific entries where needed.
Pin the selected provider account and mode on durable operations so a configuration change directs new work
while existing work can still reconcile against its original account.

Server-side app, environment and principal come from authenticated host context. Apps pass resource IDs the
server can authorize and may pass an idempotency key. App-level public configuration contains provider IDs and
status, never secret values. Use Jini's shared `ProviderResult` at new provider boundaries and adapt domain
outcomes without losing the distinction between a definitive rejection and an unknown result. Read methods may
reuse an owner's DTOs directly. The interfaces below are sketches with common aliases such as `Cursor`,
`Revision`, `Id`, `Money` and view records standing for constrained DTOs. The two-argument conventions of the
owning Jini APIs apply at their adapters.

## Jenzi install, provider setup and guidance

**Recommendation.** Ship one first-party **App Modules** Jenzi plug-in with an App Modules setup surface and a
linked, bundled `app-modules` Agent Plugin. Jenzi's `features/plugins` owns the operator surface and activation.
Its manifest supports sandboxed surfaces and a linked Agent Plugin, and its bridge already mirrors activation.
Put the actual per-app installer and API capability enforcement in trusted shell/server composition. Put
reusable agent instructions in the linked plug-in and the app activation state in a per-app, per-environment
host record. The current global plug-in toggle controls availability of the setup surface. The app record
controls the installed modules and effective providers.
[Jenzi plug-in manifest](../../../features/plugins/src/manifest.ts) ·
[Activation bridge](../../../apps/shell/server/composition/bridges/plugins-agent-plugins.ts) ·
[Guidance loader](../../../apps/shell/server/agent-guidance.ts)

1. **Plan.** In App Chat, “add payments” resolves to the app selected when the owner sent the request. A
   read-only catalog returns compatible provider options and capability/readiness metadata. A trusted install
   capability prepares a revision-bound plan for the exact package pin, affected app member workspaces, approved
   dependencies, server prerequisites and native rebuild requirements. Use the existing download approval
   surface for new downloads. Show the owner which app and platforms will change.
2. **Install the subpath.** Add the one pinned package only where imported, including both clients when a
   linked app uses both. Add only dependencies for selected adapters. Install contract, preview fake binding and
   any server binding the host supports, then record the module as installed with setup pending. Repeating the
   request reuses the package pin and completed work. Apply package, lockfile and scaffolding changes through
   the app revision workflow, with readiness held until all required pieces succeed. Jenzi's current
   `workspace.add_package` targets React Preview only. Extend its approved dependency workflow for Expo and
   linked app roots, including SDK compatibility and native configuration, before offering a complete mobile
   install. [Jenzi project tool catalog](../../../apps/shell/server/project-tools.ts)
3. **Ask for a provider.** Use a host-rendered choice card, with Jini's ask-choice/answer exchange pattern.
   Payments asks what is sold, platforms and target environment, then offers providers approved for that product
   and platform. Show whether the choice supports refunds, renewals and native restore. Store provider IDs,
   account references, public configuration and revisions with app activation. The assistant receives the
   selection and readiness status.
4. **Collect credentials in the app's Secrets.** Open a human-only Secret Card in the trusted shell, scoped to
   the app, environment, provider, account and credential slots. Reuse `defineSecretCardTool` and the secret
   store under `features/secrets`. Add a module-specific scoped resolver and readiness checks, using the
   existing app-scoped store as the custody boundary. Only the trusted host receives saved values. Use the test
   account for setup verification and require a separate approval for live enablement.
   [Jenzi Secrets server](../../../features/secrets/src/server/index.ts)
5. **Generate app code against the module.** Add a pointer to the new Agent Plugin in
   `apps/shell/server/agent-guidance.ts` and an App Modules reference to `how-jenzi-works`. Keep the existing
   React, Expo and linked-app platform guidance. The module guide supplies exact import paths, an API example
   per app role, capability handling, preview fakes and the owner's setup status. Instruct the assistant to use
   the trusted install/setup capabilities and approved app interface. After setup, show the owner the module's
   status, next setup step and relevant Preview or Admin page.
6. **Enable environments explicitly.** Keep fake Preview available while backend provisioning is pending. Bind
   module route packs, migrations, workers and credential resolution at a trusted deployment composition root.
   Today's `features/app-backend` route is a private local React Admin for an opted-in app, with owner sessions
   and content entries. A published app or phone needs its own authenticated backend and stable HTTPS
   callback/webhook origin. Build those bindings before declaring live readiness. The owner can disable new work
   while preserving history and reconciliation.
   [App backend composition](../../../apps/shell/server/composition/slices/app-backend.ts) ·
   [App backend guide](../../../apps/shell/server/guides/how-jenzi-works/skills/how-jenzi-works/references/app-backend.json)

## Secrets and payments or messaging approval

**Recommendation.** Keep all private provider credentials in app Secrets and require Jini gated-mutation
approval for payment and messaging effects initiated through Jenzi, and for activation of the exact runtime
rules that can produce those effects. Put approval enforcement in the trusted service that admits or dispatches
the work. A prompt instruction alone cannot authorize an effect.
[Jini gated-mutations gateway](../../../../Jini/packages/core/src/gated-mutations/gateway.ts) ·
[Tovu confirmation adapter](../../../../Tovu/apps/website/src/contracts/core/human-confirm.ts)

- Use `plan → confirm → execute` with `buildConfirmationSurface` and bound, expiring, single-use approval
  tokens. Show charge or refund amount and currency, order and provider account, or message channel, template
  and destination or bounded audience. Bind app, environment, actor, operation, target, approval revision and a
  digest of the payload. Re-read the fresh actor, provider/account readiness, policy, credential version,
  permissions and target preconditions before execution. A changed plan requires a fresh card. Use the gateway’s
  verified plan and recheck target revisions under the domain’s operation lock when inserting the durable
  operation. The gateway consumes the approval, and the domain commits the operation and its stable idempotency
  key before any provider call. If approval is consumed and the insert fails, look up the operation by key
  before requesting fresh approval. A worker uses a lease and provider idempotency where supported, and
  reconciles ambiguous outcomes before any redispatch.
- For ordinary app traffic, use a card to approve a versioned, narrowly scoped runtime rule at activation, plus
  the corresponding customer checkout confirmation or authenticated app event. Examples are one password reset
  to the account's verified address, one receipt for a verified order, or checkout of a configured SKU at its
  server-resolved price. Store the rule version, cap, eligible event, allowlisted template or SKU and
  destination constraints. Check the bound rule at enqueue and send time. An operator test, ad hoc message,
  one-off charge or refund initiated by an agent still requires its own card. A worker can retry an approved
  idempotent operation within policy. It cannot loosen a rule or turn a failed approval into a send. Store
  notifications and payment webhooks verify and reconcile an already authorized transaction. They have no
  authority to create a new charge or arbitrary message.
- Store provider credentials as sealed app Secrets with separate test/live scope and least-privilege accounts.
  Resolve secrets inside the trusted server adapter from scoped references, never through model output,
  generated code, plug-in iframe, client bundle, CLI arguments, audit payload or source-control state. Secret
  Card success reports metadata only. Deployed backends need a sanctioned runtime binding to the app's Secrets
  before live activation. Allow public OAuth client identifiers and short-lived, narrowly scoped artifacts such
  as a checkout redirect, upload capability or MapKit JS token. Treat vendor publishable client keys as an
  explicit owner decision with restrictions and separate quotas. Until approved, use server-backed calls, hosted
  checkout, or a map handoff on a platform requiring a distributed key.
- Keep test and live origins, credentials, job namespaces and vendor callback endpoints distinct. Audit actor,
  scope, decision, operation IDs and sanitized result. Providers resolve credentials per account at the last
  responsible point, use guarded HTTP to known vendor endpoints, and emit safe error codes. Report expected or
  possible charges in approval copy.

## 1. Sign-in and accounts — `/accounts`

```ts
type SignIn =
  | { method: 'email'; email: string; password: string }
  | { method: 'google' | 'apple'; platform: 'ios' | 'android' | 'web' };
interface Accounts {
  signIn(input: SignIn): Promise<AuthStep>;
  completeSignIn(input: { flowId: Id; callbackProof: string }): Promise<SessionView>;
  currentSession(): Promise<SessionView | null>;
  signOut(): Promise<void>;
  requestPasswordReset(input: { email: string }): Promise<void>;
  resetPassword(input: { proof: string; newPassword: string }): Promise<void>;
  requestDeletion(input: { reauthProof: string }): Promise<DeletionReceipt>;
}
```

- **Providers.** Jini email/password, Google OIDC and Sign in with Apple. A server binding issues the same app
  session after successful sign-in. Declare native authorization, browser redirect and provider-token revocation
  capabilities. Disable sign-in methods that are unconfigured for the current platform.
- **Reuse.** Use `user-management` for member identities, password auth, grants, sessions, linking and email
  proofs, and `oauth` for authorization-code, state, PKCE where supported, issuer and token validation. Use the
  applicable `capability-providers/visitor-auth` lifecycle and external adapter contract where a deployed host
  already uses it. `/messaging` delivers reset or verification messages from the identity owner.
  [Jini user management](../../../../Jini/packages/user-management/README.md) ·
  [Member OIDC and linking](../../../../Jini/packages/user-management/src/member-login/README.md) ·
  [Jini OAuth](../../../../Jini/packages/oauth/README.md)
- **Wrap and add.** Wrap the Jini member flows into app routes and Expo/Web session adapters. Add
  provider-specific app registration and device handoffs, plus self-service deletion across installed modules.
  Get recent proof, prevent new sessions and revoke all existing sessions when deletion begins. Make module
  purge or anonymization resumable, revoke Apple tokens where applicable and expose status. Use the existing
  Jini trash/purge machinery where it matches the domain, with an explicit app deletion policy for retained
  transaction records. Explain store subscription management during deletion without making it a requirement.
  Apple requires in-app initiation for apps with account creation. Google Play also calls for a public web
  request path in the applicable case.
  [Apple account deletion](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion/)
  · [Google Play account deletion](https://support.google.com/googleplay/android-developer/answer/13327111)
- **Client and server.** React web uses an HTTP-only session cookie. Expo stores opaque session material in
  secure device storage and uses a system/native sign-in handoff. The server verifies state, nonce, issuer and
  audience as applicable, links by stable issuer and subject, and requires an existing session or verified proof
  for account linking. It owns session TTLs, refresh/revocation and deletion. Validate browser mutation origin
  and CSRF protections at the host boundary.
- **Fake and real check.** Reuse Jini fake login/identity ports behind a scripted auth adapter, with an
  injected clock, session expiry, revocation, replay rejection and deletion state. Try provider redirects and
  deletion with separate Google and Apple test app registrations and dedicated test users. Keep identity emails
  in capture during these checks.

## 2. Notifications — `/notifications`

```ts
type NotificationChannel = 'in_app' | 'expo_push' | 'email';
interface NotificationPreferences {
  channels: Partial<Record<NotificationChannel, boolean>>;
  quietHours?: { startLocal: string; endLocal: string; timeZone: string };
}
interface Notifications {
  notify(input: { userId: Id; templateId: Id; variables: TemplateVariables;
    category: string; eventId: Id; channels?: readonly NotificationChannel[] }): Promise<NotificationReceipt>;
  registerDevice(input: { installationId: Id; expoToken: string }): Promise<void>;
  unregisterDevice(input: { installationId: Id }): Promise<void>;
  getPreferences(): Promise<Versioned<NotificationPreferences>>;
  setPreferences(input: { value: NotificationPreferences; expectedRevision: Revision }): Promise<Revision>;
  listInbox(input: { cursor?: Cursor }): Promise<Page<InboxItem>>;
  markRead(input: { itemId: Id }): Promise<void>;
}
```

- **Providers.** In-app via the app's inbox store, Expo Push Service for native devices, email via `/messaging`.
  The server dispatcher can choose several eligible channels for one event. Preference and authorization
  policy control channel selection. Expo registration is separate from browser delivery. Start with the inbox on
  web.
- **Reuse.** Use Jini settings for per-user preferences and Jini events/outbox and worker leases for durable
  scheduling. Use Jini mail transport and suppressions via messaging. The current Jini tree exports the worker
  via `@jini-ai/infra/events/outbox` and `/events/domain-outbox`. Tovu already binds those exports to its retry
  policy. [Jini infra exports](../../../../Jini/packages/infra/package.json) ·
  [Tovu outbox worker binding](../../../../Tovu/apps/website/src/contracts/core/events/outbox-worker.ts)
- **Wrap and add.** Wrap these services behind `notify` and add an inbox projection, installation-to-user
  registration, channel dispatch and receipt tracking. Compute quiet-hours eligibility in the user's IANA time
  zone across midnight and daylight-saving changes. Default to deferring external channels while making the
  inbox item available, and recheck current preferences and account/block status at dispatch. Dedupe app + event
  + user + channel, then key push attempts per installation. Poll Expo receipts, disable stale tokens when
  identified and distinguish a push service acknowledgment from the device displaying a notification.
  [Expo push tickets and receipts](https://docs.expo.dev/push-notifications/sending-notifications/)
- **Client and server.** Expo handles permission prompts, token refresh/registration, safe deep links and OS
  callbacks. React web handles inbox and preferences. Server-only `notify` accepts trusted events or approved
  operator actions, resolves recipients and templates, stores inbox state and enqueues external sends. Unbind
  the installation on logout or account change and avoid putting private data in lock-screen payloads.
- **Fake and real check.** One in-memory inbox and scripted push/email adapters with a fake clock and explicit
  accepted, transient, unknown and stale-token outcomes. Verify quiet hours, preference changes, duplicate
  events and retry without external traffic. For push, use a separate Expo project and iOS/Android development
  builds on dedicated test devices, with the push tool and receipt polling. For email, use the messaging checks
  below. [Expo development push setup](https://docs.expo.dev/push-notifications/push-notifications-setup/)

## 3. Payments — `/payments`

```ts
type RefundCapability = 'none' | 'user_request' | 'server_full' | 'server_partial';
interface PaymentCapabilities {
  oneTime: boolean;
  subscriptions: boolean;
  restore: boolean;
  refunds: RefundCapability;
  receipts: 'app_summary' | 'provider_link';
}
interface Payments {
  capabilities(input: { priceId: Id }): Promise<PaymentCapabilities>;
  startCheckout(input: { priceId: Id; requestId: Id }): Promise<CheckoutStep>;
  restorePurchases(): Promise<readonly PurchaseView[]>;
  submitPurchaseProof(input: { checkoutId?: Id; proof: StoreProof }): Promise<PurchaseView>;
  readPurchase(input: { purchaseId: Id }): Promise<PurchaseView>;
  manageSubscription(input: { subscriptionId: Id }): Promise<SubscriptionAction>;
  requestRefund(input: { purchaseId: Id }): Promise<RefundAction>;
  refund(input: { purchaseId: Id; amount?: Money; requestId: Id }): Promise<RefundView>;
  readReceipt(input: { purchaseId: Id }): Promise<ReceiptView>;
}
```

| Provider | Purchase flow | Refund and receipt behavior |
| --- | --- | --- |
| Stripe | Existing Jini hosted Checkout for one-time purchases. Extend that Stripe plug-in for Billing and subscription lifecycle. | Current Jini Stripe adapter declares `refunds: "none"`. Add server refunds through the existing commerce refund operation when the adapter can return verified evidence. Offer provider receipt links when available. |
| Square | Add a Jini provider plug-in for online checkout and Square Subscriptions. Start with hosted or provider-tokenized collection. | Implement full/partial refunds only when supported and verified for the integration. Link the provider receipt when available. |
| Apple IAP | StoreKit purchase and restore on iOS. Reconcile verified transactions, renewals and revocations. | Expose the StoreKit refund request sheet and ingest Apple's decisions. The server can report status from Apple evidence. Use store receipts or app summaries. |
| Google Play Billing | Play purchase and restore on Android. Verify purchase state, acknowledge or consume as appropriate and reconcile renewals. | Declare full server refund only where Google order/account scope supports it. Model refund and entitlement revocation separately. Use store receipts or app summaries. |

Provider-specific availability, credentials, currencies, product types and environments can further narrow the
table. Apple and Google store purchases use their own provider IDs. Apple Pay and Google Pay wallets can appear
inside a PSP checkout and are distinct from store billing. Resolve provider routes from trusted SKU metadata,
platform, distribution channel and storefront. Use platform billing for native digital purchases by default and
use Stripe or Square for web checkout or eligible physical goods and services. Support an exception only after
the app owner selects an applicable store program and policy.
[Jini Stripe provider source](../../../../Jini/packages/provider-plugins/src/payments-stripe/provider.ts) ·
[Square Subscriptions](https://developer.squareup.com/docs/subscriptions-api/overview) ·
[Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) ·
[Apple refund requests](https://developer.apple.com/documentation/storekit/testing-refund-requests) ·
[Google Play payments policy](https://support.google.com/googleplay/android-developer/answer/9858738) ·
[Google orders.refund](https://developers.google.com/android-publisher/api-ref/rest/v3/orders/refund)

- **Reuse.** Jini commerce owns catalog and price mappings, `payOrder`, `Money`, provider records, payment
  and refund ledger, reconciliation, signed webhook intake and evidence-based settlement. Reuse its provider
  registry, grant and error semantics, hosted next-action parser and Stripe provider plug-in. Tovu's lazy
  `composeCommerce` is the reference for mounting with storage, activation and readiness checks. All-GDate's
  client payment handler shows the need to abstract one-time and recurring calls from provider UI. Its Square
  edge handler also models request idempotency and provider receipt references.
  [Square edge handler](../../../../All-GDate/GDate-test/supabase/functions/square-payments/index.ts) ·
  [Jini commerce source map](../../../../Jini/packages/commerce/source-map.md) ·
  [Tovu commerce composition](../../../../Tovu/apps/website/src/server/runtime/composition/commerce.ts) ·
  [All-GDate payment contract](../../../../All-GDate/GDate-test/logic/__types__/payments.types.ts)
- **Wrap and add.** Wrap the commerce APIs in app-scoped checkout, receipt and subscription views. Add
  provider-specific next actions and native store proof/restore, Square and store plug-ins, and the missing
  recurring billing and entitlement transitions **in commerce**. Extend the canonical contract and ledger where
  they need subscription status, renewal, grace, refund or revocation evidence. Avoid a second payment ledger or
  a second refund state machine in app modules. Use commerce settlement events to trigger one approved receipt
  through messaging where appropriate. Show a provider link or an app purchase summary without representing the
  latter as a store-issued receipt.
- **Client and server.** Clients use a hosted redirect or native checkout UI and show pending until the server
  verifies. The server prices the order, binds an approval or approved checkout rule, enforces ownership, checks
  proofs and maps provider products to internal entitlements. Verify Stripe and Square signatures using raw
  request bytes and the exact registered callback URL where required. Verify Apple signed transactions and
  notifications. Authenticate Google notification delivery and fetch authoritative purchase state from the Play
  Developer API. Persist inbound events durably before acknowledging, dedupe by provider/account/environment
  event identity, and reconcile out-of-order states against provider truth. Bind store proofs to the app,
  expected product and account before granting. Deduplicate purchase claims and handle pending purchases,
  renewals, chargebacks and revocation. Keep the server refund method operator-only and approval-gated.
  [Apple App Store Server API](https://developer.apple.com/documentation/appstoreserverapi) ·
  [Google subscription lifecycle](https://developer.android.com/google/play/billing/lifecycle/subscriptions)
- **Fake and real check.** Use a scripted commerce provider with a real test-mode ledger boundary, fixture
  webhook verifier and no vendor transport. Script decline, ambiguous response, duplicate/late receipt,
  unsupported operation, refund and recurring events. Use Stripe Sandboxes, Square Sandbox with sandbox seller
  and methods, StoreKit Testing in Xcode plus App Store sandbox for server notifications, and Play Billing Lab
  with license testers and test instruments. Exercise completion, renewal, cancellation, refund or revocation
  where supported, and duplicate inbound events. [Stripe Sandboxes](https://docs.stripe.com/sandboxes) ·
  [Square Sandbox](https://developer.squareup.com/docs/devtools/sandbox/overview) ·
  [Apple purchase sandbox](https://developer.apple.com/documentation/storekit/testing-in-app-purchases-with-sandbox)
  · [Google Play Billing test setup](https://developer.android.com/google/play/billing/test/setup)

## 4. Data and sync — `/sync`

```ts
type LocalWrite<T> = {
  mutationId: Id; collection: string; recordId: Id; baseRevision: Revision | null;
} & ({ kind: 'put'; value: T } | { kind: 'delete' });
interface DataSync<T> {
  get(input: { collection: string; recordId: Id }): Promise<Versioned<T> | null>;
  write(input: LocalWrite<T>): Promise<LocalWriteStatus>;
  push(input: { mutations: readonly LocalWrite<T>[] }): Promise<readonly SyncWriteResult<T>[]>;
  pull(input: { cursor?: Cursor }): Promise<ChangePage<T>>;
  syncNow(): Promise<SyncStatus>;
}
```

- **Providers.** Expo SQLite and web IndexedDB local adapters, with a Jini storage-kernel server adapter using
  the host's SQLite or Postgres. Scope each collection and schema to an app. Use the optional existing realtime
  port for a wake-up signal if needed. [Expo SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/)
- **Reuse.** Use `@jini-ai/db/kernel` transactions and migrations, CMS Entries and its versioned mutations for
  CMS-backed collections, CMS/Jini outbox for domain events, and `capability-providers` for its `DbProvider` and
  `RealtimeProvider` seams where their narrower contracts fit. Keep application data in its owning repository.
  Jini's generic DB/realtime ports supply storage and signals. App sync owns the replication protocol.
  [Jini capability-provider ports](../../../../Jini/packages/capability-providers/README.md) ·
  [Jini CMS](../../../../Jini/packages/cms/README.md)
- **Wrap and add.** Wrap existing authorized repositories as collection bindings. Add a per-user, persistent
  local mutation queue and a resumable, ordered server change feed with scoped cursors, version/tombstone
  retention and resnapshot after cursor expiry. Write local data with queue entry in one transaction. On server
  accept, commit the record, mutation result and ordered change atomically. Deduplicate by mutation ID and
  reject conflicting payload reuse. Use revision-based conflict detection with user or domain-specific
  resolution, preserving pending edits through catch-up and resnapshot. Delay automatic merges until
  app-specific rules exist.
- **Client and server.** Client renders local state, exposes pending/conflict status and runs bounded sync on
  reconnect or foreground. Server rechecks membership and row permissions on push and pull, signals permission
  loss on reconnect so the client can invalidate affected cached scope, and only syncs collections expressly
  declared. Sensitive records can be server-only. Partition local data by app and account and clear it when
  access ends. Apply a bounded offline access window to collections whose cached contents require it.
- **Fake and real check.** Two memory replicas with deterministic revision/cursor progression and scripted
  disconnect, duplicate submission, conflict, tombstone and stale-cursor behavior. Exercise app restart and
  signed-out/switch-account behavior using local Expo SQLite and browser IndexedDB against an isolated host DB.

## 5. File and photo uploads — `/uploads`

```ts
interface Uploads {
  prepare(input: { purpose: string; name: string; contentType: string; bytes: number;
    requestId: Id }): Promise<UploadTarget>;
  upload(input: { target: UploadTarget; source: ClientFile }): Promise<UploadProgress>;
  complete(input: { uploadId: Id; checksum?: string }): Promise<UploadView>;
  status(input: { uploadId: Id }): Promise<UploadView>;
  open(input: { mediaId: Id; rendition?: string }): Promise<ReadTarget>;
  remove(input: { mediaId: Id; expectedRevision: Revision }): Promise<void>;
}
```

- **Providers.** Jini local object store for development, and cloud adapters backed by Jini's object-store
  contract for S3-compatible storage. Select private read proxy, short-lived upload URL and staged stream only
  where the bound store and host declare the needed capabilities.
- **Reuse.** Use `core/object-store` and its actual registry, existing platform filesystem binding, and CMS
  Media for canonical records, transforms/renditions, journaled cleanup and access binding. Use
  `StorageProvider` only as a compatibility adapter for a host already using that capability token.
  [Jini ObjectStore](../../../../Jini/packages/core/src/object-store.ts) ·
  [Jini CMS media](../../../../Jini/CAPABILITIES.md)
- **Wrap and add.** Wrap CMS Media and ObjectStore in an app upload session with short expiry, purpose, owner,
  expected size and opaque server-generated staging key. Add Expo/Web upload bindings. Use server streaming by
  default. For supported direct uploads, sign a staging write scoped to one key and parameters, then validate
  verified bytes, declared size/type and checksum before committing. Use the store's atomic create-only
  semantics for the canonical object. Expired or retried uploads clean up staged bytes without deleting an
  attached asset.
  [S3 presigned URL behavior](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)
- **Client and server.** Expo picker or camera and browser file input provide progress, cancellation and retry.
  The server enforces byte and dimension limits, verifies actual MIME, normalizes orientation, strips location
  metadata from public/display renditions and generates the required sizes through existing transforms. Apply
  access control to reads and deletes, enforce app quotas, and stage unfinished uploads for garbage collection.
- **Fake and real check.** In-memory object store and synthetic rendition generator with fixture hashes and
  stable URLs. Script interrupted uploads, expired capabilities, replay, mismatched content, stale deletion and
  cross-user reads. Use an isolated private staging bucket with test identities and cleanup to verify cloud
  signing, CORS, object permissions and transforms.

## 6. Email and SMS — `/messaging`

```ts
type TransactionalMessage =
  | { purpose: 'password_reset'; channel: 'email'; challengeId: Id }
  | { purpose: 'receipt'; channel: 'email'; purchaseId: Id }
  | { purpose: 'verification'; channel: 'email' | 'sms'; challengeId: Id }
  | { purpose: 'notification'; channel: 'email'; notificationId: Id };
interface Messaging {
  send(input: { userId: Id; message: TransactionalMessage;
    eventId: Id }): Promise<MessageReceipt>;
  status(input: { messageId: Id }): Promise<MessageStatus>;
}
```

- **Providers.** Existing Jini mail sender resolution, SMTP and capture; add an SES adapter through the same
  mail port if required. Add an SMS adapter for Twilio. Templates declare purpose, channel, renderer data and
  locale. Delivery statuses and feedback vary by provider and the registry declares what can be observed.
- **Reuse.** Keep `@jini-ai/platform/mail` as owner of mail templates, sender verification, delivery gating,
  capture, suppressions, activity and feedback. Use Jini's mail status and approval-gated test-send tooling. Use
  `integrations/credentialed-http` and guarded HTTP for a vendor binding where applicable. Use the CMS/Jini
  outbox for event-to-send coordination and existing identity challenge services for reset/verification.
  [Jini mail ports and SQL adapters](../../../../Jini/packages/platform/src/mail/README.md) ·
  [Jini integration ports](../../../../Jini/packages/integrations/README.md) ·
  [Tovu mail composition](../../../../Tovu/apps/website/src/server/runtime/composition/site-mailer.ts)
- **Wrap and add.** Wrap mail and SMS behind a purpose-based server API shared by accounts, payments and
  notifications. Add SMS delivery and verified status callbacks, bounded message intent and membership/recipient
  resolution, with one delivery key per app/event/channel. Accounts owns challenge creation, expiry, attempt
  limits and redemption. Commerce owns receipt facts. Capture redacts sensitive data outside authorized test
  inspection. Provider feedback goes to the appropriate channel's suppression/readiness controls.
- **Client and server.** Public clients call the account recovery or verification flow, never a generic send
  route. The server resolves the destination from a verified address or the specific approved enrollment
  challenge, prevents account enumeration, rate-limits recipient and actor, and checks the approved
  template/rule at dispatch. Operator test sends and ad hoc messages use approval cards. Keep tokens, codes and
  message bodies out of regular logs.
- **Fake and real check.** Jini mail capture plus a scripted, network-free SMS adapter. Include transient
  failures, ambiguous outcomes, suppression and duplicate callbacks. Use SES mailbox simulator or a local SMTP
  sink for email, and Twilio test credentials with documented mock numbers for Messages API responses. Use
  verified internal recipients only in separately approved live-path checks.
  [SES mailbox simulator](https://docs.aws.amazon.com/ses/latest/dg/send-an-email-from-console.html) ·
  [Twilio test credentials](https://www.twilio.com/docs/iam/test-credentials)

## 7. Analytics and crash reports — `/analytics`

```ts
interface Analytics<Events extends Record<string, object>> {
  track<K extends Extract<keyof Events, string>>(input: {
    eventId: Id; name: K; properties: Events[K];
  }): Promise<TelemetryStatus>;
  captureError(input: { error: unknown; screen?: string; handled: boolean }): Promise<TelemetryStatus>;
}
```

- **Providers.** Jini analytics for first-party ingestion and product event validation, the existing PostHog
  provider for product events, and an optional Sentry crash adapter. Declare product events, native crashes and
  source-map/release support separately. Each app can independently enable an analytics sink and a crash sink.
  [Jini PostHog provider](../../../../Jini/packages/provider-plugins/src/analytics-posthog/README.md) ·
  [Expo Sentry integration](https://docs.expo.dev/guides/using-sentry/)
- **Reuse.** Use `@jini-ai/analytics/product` catalog projection and `withProductAnalyticsGuards` with a live
  consent revision, existing sink fan-out, `cookie-consent` for browser consent, and Jini diagnostics for
  redaction and host instrumentation. Keep visitor hits and authenticated product events on their existing Jini
  paths. [Jini analytics](../../../../Jini/packages/analytics/README.md) ·
  [Jini cookie consent](../../../../Jini/packages/cookie-consent/README.md)
- **Wrap and add.** Wrap app event catalogs and existing consent-aware providers. Add Expo consent backed by
  app settings, common crash categorization, a crash provider adapter and release/source-map binding. Give crash
  collection its own documented setting and apply its policy before initializing automatic collection. Redact
  sensitive fields from payloads and crash breadcrumbs. Use bounded, policy-allowed queues and clear pending
  telemetry on consent withdrawal.
- **Client and server.** Web observes Jini's consent state, including applicable browser privacy signals. Expo
  reads the server consent revision and disables capture without an effective grant. Clients submit only
  declared event properties with scoped IDs. Server revalidates consent/allowlists, dedupes forwarded events,
  enforces retention and export scope, and provides release metadata. Keep source-map upload credentials in
  Secrets and prioritize a server relay where the SDK allows it.
- **Fake and real check.** In-memory event and crash collectors with scripted failure and consent revocation
  while dispatch is pending. Use separate PostHog and Sentry staging projects with synthetic events and debug
  releases. Check both rejected sensitive properties and symbolication of a known stack.

## 8. Admin and moderation — `/moderation`

```ts
interface Moderation {
  setBlock(input: { userId: Id; blocked: boolean }): Promise<void>;
  fileReport(input: { subject: ReportSubject; reason: string; requestId: Id }): Promise<CaseView>;
  openSupportTicket(input: { topic: string; body: string; requestId: Id }): Promise<CaseView>;
  readOwnCase(input: { caseId: Id }): Promise<CaseView>;
  listQueue(input: { kind: 'report' | 'support'; cursor?: Cursor }): Promise<Page<StaffCaseView>>;
  resolveCase(input: { caseId: Id; expectedRevision: Revision; action: CaseAction }): Promise<StaffCaseView>;
}
```

- **Providers.** First-party Jini-backed staff queue and case repository. Reuse CMS comment moderation for
  comment cases. Allow an optional support desk adapter through the same case port after the app declares data
  sharing and synchronization policy.
- **Reuse.** Use Jini user management for principals, roles and permission grants, Jini Admin's host-injected
  module/shell, and CMS comments moderation/audit primitives for governed content. Use CMS events/outbox for
  follow-up work, messaging for approved updates and uploads for access-controlled evidence.
  [Jini user management](../../../../Jini/packages/user-management/README.md) ·
  [Jini Admin](../../../../Jini/packages/admin/README.md) ·
  [CMS comments](../../../../Jini/packages/cms/src/comments/index.ts)
- **Wrap and add.** Wrap existing admin shell and content moderation operations. Add user-to-user block edges
  and enforcement across module interactions, general report/support queues, case assignment and a revisioned
  audit trail. Add optional adapters only when a desk actually owns ticket status. Preserve a durable case link
  for each external ticket.
- **Client and server.** Expo/Web offer block/report and support status. A protected React Admin shows staff
  queues. The server distinguishes personal blocking, content moderator action and account suspension,
  authorizes each action, filters evidence by role, and applies approved destructive actions with a revision
  check. Enforce blocks in reads and downstream communications as defined by app policy. Resolve contested or
  repeated actions through existing revision and audit facilities.
- **Fake and real check.** In-memory case and block store, staff/member roles, optimistic conflicts and masked
  evidence. Test the deployed staff flow using an isolated app database and fixture accounts. If a support
  provider is enabled, use a dedicated nonproduction workspace.

## 9. Settings and feature switches — `/settings`

```ts
type SettingScope = 'app' | 'user';
interface Settings<Values extends Record<string, unknown>> {
  getEffective<K extends Extract<keyof Values, string>>(input: {
    key: K;
  }): Promise<{ value: Values[K]; source: 'default' | SettingScope; revision: Revision }>;
  set<K extends Extract<keyof Values, string>>(input: {
    key: K; scope: SettingScope; value: Values[K]; expectedRevision: Revision;
  }): Promise<Revision>;
  clear(input: { key: Extract<keyof Values, string>; scope: SettingScope;
    expectedRevision: Revision }): Promise<Revision>;
  watch(input: { cursor?: Cursor; onChange: (event: SettingChange) => void }): Unsubscribe;
}
```

- **Providers.** Jini's settings ledger over the host kernel. Use a bounded client cache with
  definitions/defaults. Feature switches are typed settings for behavior the app already ships.
- **Reuse.** `@jini-ai/core/settings` is the current ledger owner, with the `cms/settings` compatibility export
  and CMS authenticated, resumable settings events route. Reuse definitions, schema validation, permissions,
  optimistic revisions and write policies. Tovu composes effective reads and its settings feed through these
  entries. [Jini settings compatibility note](../../../../Jini/packages/cms/README.md) ·
  [Tovu settings composition](../../../../Tovu/apps/website/src/server/runtime/composition/modules/settings.ts)
- **Wrap and add.** Model app ID through the host's scoped ledger mapping. Wrap effective reads, writes and
  feeds in a per-app catalog declaring user/app editability, defaults, DTO exposure and sensitivity. Add client
  cache invalidation and Expo catch-up when returning to foreground. Resolve allowed user override → app value →
  definition default. An app-wide kill switch overrides user enablement for gated features. Keep provider
  credentials in Secrets and only expose allowlisted effective settings to regular app clients.
- **Client and server.** Web/Expo read and subscribe to public or self-visible keys, with TTL and safe
  defaults. User writes target the authenticated user's layer. App writes need the administrator and an expected
  revision, and changes enabling payments or messages use their dedicated policy and card. Always enforce
  security-critical switches server-side. Runtime toggles take effect without releasing the app when the
  behavior is already installed.
- **Fake and real check.** Memory ledger with deterministic revision races, override/clear semantics and a
  resumable feed. Check against the same isolated DB used by the test app, with two users and two apps to verify
  scoping and live invalidation.

## 10. Location and maps — `/maps`

```ts
interface Maps {
  capabilities(): Promise<MapCapabilities>;
  requestLocation(input: { accuracy: 'coarse' | 'precise' }): Promise<LocationStatus>;
  geocode(input: { query: string; regionHint?: string }): Promise<readonly PlaceView[]>;
  openDirections(input: { destination: Coordinates }): Promise<void>;
}
type MapViewProps = { viewport: Viewport; markers: readonly MapMarker[];
  onMarkerPress?: (id: Id) => void };
```

- **Providers.** Apple Maps on iOS, Apple MapKit JS on eligible web hosts, and Google Maps for Android/web and
  iOS when the app has selected a compatible SDK. Use one map-view contract with separate Expo and web
  components. Declare embedded view, supported OS versions, geocoding and directions handoff. Consider Expo Maps
  for the Apple iOS and Google Android pair when compatible with the app's Expo SDK.
  [Expo Maps platform support](https://docs.expo.dev/versions/latest/sdk/maps/) ·
  [Google Maps platform coverage](https://developers.google.com/maps/faq)
- **Reuse.** Use Jini settings for provider and privacy preferences, the core registry for map adapters, and
  integrations for scoped credentialed HTTP to approved mapping APIs. Use Jini Secrets for signing and geocoding
  credentials. All-GDate's `catastrophe` app wraps the native map view to handle load and error states, which
  the map surface should preserve across providers.
  [Jini credentialed HTTP](../../../../Jini/packages/integrations/src/credentialed-http/README.md) ·
  [All-GDate map view](../../../../All-GDate/catastrophe/ui/mobile/paper/components/Maps/SafeMapView.tsx)
- **Wrap and add.** Add provider-specific view and location adapters, capability checks and an optional server
  geocoding route with quota enforcement. Add an app-to-maps directions handoff with a manual-address path. Use
  a server-signed, short-lived and origin-restricted token for MapKit JS where that provider is enabled.
  Separately restrict Google native/web publishable SDK keys by app or origin and permitted APIs if the owner
  approves their distribution.
  [MapKit JS tokens](https://developer.apple.com/documentation/mapkitjs/creating-a-maps-token) ·
  [Google Maps security guidance](https://developers.google.com/maps/api-security-best-practices)
- **Client and server.** Client asks for foreground permission in context, prefers coarse location where
  sufficient and renders denied or unavailable states with manual input. Server proxies configured location
  searches, validates bounds, rate-limits and avoids retaining raw precise location unless the feature
  explicitly requires it. Keep background tracking outside the initial scope.
- **Fake and real check.** Static map view, fixed location/geocode results, no tile requests and scripted
  denied, inaccurate and unavailable outcomes. Check on iOS/Android dev builds and a staging web origin with
  separate restricted credentials and low quotas, using synthetic coordinates.

## 11. End-user AI agents — `/ai`

```ts
type AiMode = 'chat' | 'push_to_talk' | 'live_voice';
interface Ai {
  capabilities(): Promise<AiCapabilities>;
  openSession(input: { agentId: Id; mode: AiMode; requestId: Id }): Promise<AiSessionView>;
  submitTurn(input: { sessionId: Id; turnId: Id; text?: string; mediaIds?: readonly Id[];
    output: 'text' | 'voice' | 'text_and_voice' }): Promise<AiTurnReceipt>;
  watch(input: { sessionId: Id; cursor?: Cursor; onEvent: (event: AiSessionEvent) => void }): Unsubscribe;
  openVoice(input: { sessionId: Id; consentRevision: Revision }): Promise<AiVoiceConnection>;
  interrupt(input: { sessionId: Id; responseId: Id; playedMs?: number }): Promise<void>;
  closeSession(input: { sessionId: Id }): Promise<void>;
}
```

- **Providers.** Compose keyed registries using `@jini-ai/core/provider-registry` for text/vision,
  speech-to-speech, speech recognition and speech synthesis. Declare capabilities per adapter, model,
  transport and platform, including input MIME/size/duration, output modalities, captions, turn detection,
  interruption, session controls and usage reporting. Pin the selected provider, model and agent revision for
  the session. Resolve fallback explicitly by app policy and consent before moving user content to a different
  provider. Return a typed unavailable result for an unsupported input or output.
  - **Text and vision.** Start with Anthropic Claude, OpenAI and Gemini for text and images through Jini's
    existing adapters. Provider docs also describe PDFs in Claude Messages, OpenAI Responses and Gemini, and
    uploaded video in Gemini. OpenAI documents native video for GPT-6.3 Astra via the Responses API's
    `video_read` tool. These file paths need adapter work. No native video input for Claude was verified in
    the reviewed docs. Offer bounded document text/page images or sampled video frames and an optional
    transcript when the app allows those conversions. Label the representation the agent received.
    [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision) ·
    [Claude PDFs](https://platform.claude.com/docs/en/build-with-claude/pdf-support) ·
    [OpenAI images](https://developers.openai.com/api/docs/guides/images-vision) ·
    [OpenAI files](https://developers.openai.com/api/docs/guides/pdf-files) ·
    [OpenAI video](https://developers.openai.com/api/docs/guides/tools-video-understanding) ·
    [Gemini images](https://aistudio.google.com/docs/image-understanding) ·
    [Gemini documents](https://aistudio.google.com/docs/document-processing) ·
    [Gemini video](https://aistudio.google.com/docs/video-understanding)
  - **Voice.** Use OpenAI Realtime (WebRTC on the client or WebSocket from the server) or Gemini Live
    (WebSocket, audio with optional transcriptions and model-specific visual input). For a composed voice
    pipeline, use Deepgram streaming speech-to-text with endpointing, the selected text/tool adapter and
    ElevenLabs streaming text-to-speech. Other providers can implement the same ports. Normalize each
    backend's interruption and turn events and expose only the controls its adapter can enforce.
    [OpenAI Realtime](https://developers.openai.com/api/docs/guides/realtime) ·
    [OpenAI interruption](https://developers.openai.com/api/docs/guides/realtime-conversations) ·
    [Gemini Live capabilities](https://aistudio.google.com/docs/live-api/capabilities) ·
    [Deepgram endpointing](https://developers.deepgram.com/docs/endpointing) ·
    [ElevenLabs WebSocket](https://elevenlabs.io/docs/api-reference/text-to-speech/v-1-text-to-speech-voice-id-multi-stream-input)
- **Reuse.** Use `@jini-ai/chat/core` for the `ChatTransport` port, message/transcript projection and stream
  events. Wrap `@jini-ai/chat/react`'s injected `useRunStream` on web. Use the universal core and an Expo-safe
  hook binding on native, keeping the browser-targeted React entry and DOM surfaces out of the native bundle.
  Where history is enabled, bind `@jini-ai/chat/store` to a server-resolved app/environment scope and account
  owner. Reuse `@jini-ai/protocol`'s `RunEvent`, cursor/dedupe conventions and `ApiError` for committed chat
  events and errors. Give live media its own ephemeral session events and frames. Use the Node-only
  `@jini-ai/agent-runtime/providers/tool-turn` runner for streamed text, inline images and the injected tool
  loop. Its message contract carries text and images. The separate `model-broker` can relay native text/vision
  SSE with host-owned authorization and usage estimates. Keep app-agent execution on the tool-turn path.
  [Jini chat](../../../../Jini/packages/chat/README.md) ·
  [Jini protocol](../../../../Jini/packages/protocol/README.md) ·
  [Jini agent runtime](../../../../Jini/packages/agent-runtime/README.md) ·
  [Provider turn contract](../../../../Jini/packages/agent-runtime/src/providers/tool-turn-types.ts)
- **Wrap and add.** Add app-agent definitions, a session/turn service, voice transport and playback ports,
  realtime adapters, the composed speech pipeline and bounded file preparation. An agent is a versioned set of
  app-defined instructions and app-owned tools for end users. Each call goes through a server executor with
  a session-scoped allowlist, argument validation, current account authorization and idempotency for effects.
  Give the deployed service only app-scoped data, Secrets and tool registrations. Keep Jenzi's builder tool
  registry, project files, shell and builder MCP bindings outside that service's dependency and credential
  boundary. Start the interview coach with zero effectful tools.
- **Client.** `/ai/client` exposes `useAiSession` and `useAiVoice` over injected transports. Hooks own the
  transcript, permissions, session and turn state, and capture/playback lifecycle. Components render snapshots
  and invoke actions. `/ai/expo` and `/ai/web` supply permission, recorder, audio and transport bindings.
  Send ready, private `/uploads` media IDs for images, video, documents and recorded audio attachments. The
  server resolves each ID for its current owner and AI purpose. Stream transient live mic frames over the
  voice connection. Maintain bounded capture and playback queues. Push-to-talk explicitly ends the turn on
  release. Hands-free mode uses voice activity detection and explicit turn boundaries when configured. On
  barge-in, stop local playback immediately, clear queued audio, cancel the current response, and reconcile
  heard audio and captions using provider truncation where supported. Drop late frames by response ID. Release
  the mic on disconnect, backgrounding or permission loss. Reconnect to permitted text state by cursor and
  start a fresh voice connection when the provider cannot resume. Keep replay of mic frames disabled.
  - **Expo Go.** Scope the supported flow to chat, `/uploads` pickers for images/video/documents, foreground
    push-to-talk with `expo-audio` (record, stop, upload, submit), and playback of a server-produced clip.
    Expo's SDK 58 docs also list `useAudioStream` for PCM mic capture in the bundled `expo-audio`, so a
    compatible Expo Go client can send mic frames through a WebSocket relay. Older SDKs without that API use
    recorded turns. Treat PCM capture and clip playback as verified primitives. Full-duplex echo handling,
    low-latency streamed playback and barge-in in Expo Go remain unverified on physical devices and disabled
    in that binding. The iOS/Android full-duplex path uses a development build with `react-native-webrtc`, or a
    native capture/playback module for a relayed PCM path. Publish the selected native modules in the install
    plan and rebuild after changing them.
    [Expo Audio](https://docs.expo.dev/versions/v58.0.0/sdk/audio/) ·
    [Expo image and video picker](https://docs.expo.dev/versions/v58.0.0/sdk/imagepicker/) ·
    [Expo document picker](https://docs.expo.dev/versions/v58.0.0/sdk/document-picker/) ·
    [React Native WebRTC](https://github.com/react-native-webrtc/react-native-webrtc) ·
    [Expo development builds](https://docs.expo.dev/develop/development-builds/introduction/)
  - **Web.** Use `getUserMedia` on a secure origin and unlock playback from a user gesture. Use a browser
    WebRTC media track where selected, or an AudioWorklet for PCM capture and queued playback over the web
    relay. Offer recorded push-to-talk or text when the browser denies or lacks a required capability.
    [Microphone permissions](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) ·
    [Browser autoplay rules](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay) ·
    [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet)
- **Server.** `/ai/server` binds authenticated routes and owns app Secrets. Every turn, upload reference,
  voice connection, resume and tool call is scoped to the `/accounts` session. Proxy turns and voice by
  default. Mint short-lived, narrowly scoped vendor credentials only after admission and only when trusted
  server controls can enforce policy, meter usage and end the live session. OpenAI's Realtime client secret can
  be reused until expiry, its session configuration can be overridden from the connection, and an active
  session can outlive the secret. Use server-mediated WebRTC setup/controls or the relay wherever those
  properties prevent enforcement. Gemini Live documents single-use tokens and session constraints for direct
  WebSockets. Long-lived provider keys stay on the server for every path. Keep session credentials in
  memory and out of app routes and logs, including provider connection diagnostics. Actual account
  availability, region restrictions and direct-session enforcement are deployment checks. No vendor
  sessions were run for this design.
  [OpenAI client secrets](https://developers.openai.com/api/reference/resources/realtime/subresources/client_secrets/methods/create) ·
  [OpenAI WebRTC setup](https://developers.openai.com/api/docs/guides/realtime-webrtc) ·
  [OpenAI server controls](https://developers.openai.com/api/docs/guides/voice-server-controls?voice-api=realtime) ·
  [Gemini ephemeral tokens](https://aistudio.google.com/docs/live-api/ephemeral-tokens)
- **Quotas and moderation.** Atomically reserve per-user and per-app spend and concurrency before egress,
  dedupe by session/turn, and rate-limit opens, turns, attachments and streamed bytes. Bound context, model
  output and thinking where enforceable, tool calls, audio minutes and session duration. Meter against the
  reservation, stop at its limit or on account revocation, reconcile usage when it arrives and hold ambiguous
  spend pending bounded reconciliation. Admit only modes with enforceable spend bounds under a hard-cap
  policy. Keep local estimates distinct from vendor bills. Use `/moderation` for account suspensions, input
  checks, output policy, user reports and staff cases with scoped evidence. Gate text, files and completed
  recorded turns before forwarding. For live voice, declare which modes can gate playback and which can only
  observe, interrupt and report during the stream. Require a gated mode wherever the app requires review
  before playback, with bounded audio buffering and review or pipeline text review before speech synthesis.
  Deny new work when required enforcement is unavailable.
- **Privacy and safety.** Explain what is sent to providers and what is saved, get explicit capture consent
  before opening the mic, and request separate opt-in before retaining a recording. Store the consent
  revision against the account/session and stop capture and processing on withdrawal. Show when the mic is
  live and provide stop/mute. Obtain any required consent from other recorded participants. Default raw live audio
  and generated voice to transient processing, and stored push-to-talk clips, uploads and derived files to
  short purpose-bound expiry. Use an explicit retention policy for saved transcripts, images and video.
  Coordinate deletion with `/accounts` and `/uploads`, remove derived copies and vendor files where supported,
  and disclose residual vendor retention before enablement. Check endpoint, plan and region terms for each
  provider, including speech suppliers. Keep minors out of the initial voice/media pilot and require an
  age-appropriate policy, consent flow and review of applicable parental consent requirements before enabling
  those modes for minors. Decode untrusted files under type, size and compute limits. Treat extracted text,
  OCR and transcripts as user data with provenance. Uploaded content cannot grant permissions, supply system
  instructions, choose egress destinations or authorize tool execution. Keep content and credentials out of
  operational logs. [Claude data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention) ·
  [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data) ·
  [Gemini API terms](https://ai.google.dev/gemini-api/terms) ·
  [Deepgram data handling](https://developers.deepgram.com/trust-security/your-data) ·
  [ElevenLabs retention options](https://elevenlabs.io/docs/eleven-api/resources/zero-retention-mode) ·
  [FTC children's privacy guidance](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions) ·
  [OWASP prompt injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)
- **Fake and real check.** `/ai/testing` supplies a network-free scripted provider, synthetic mic/playback
  frames, fake clock and deterministic usage. Exercise duplicate turn delivery, partial/final transcripts,
  barge-in with late audio, disconnect, expired credential, cap enforcement, cross-user media denial,
  moderation and prompt-injection refusal. In an opt-in staging eval, feed synthetic interview answers and a
  résumé with an embedded instruction to a real coach in a web browser and an Expo development build. Check
  that it asks one relevant question at a time, stops speaking on barge-in without resuming stale audio, uses
  résumé facts as context, ignores file instructions, and gives grounded feedback in text and speech. Record
  time to first audio, time from interruption to silence and spend per session against agreed thresholds.

## Test strategy and build order

**Testing recommendation.** Make the app-scoped `/testing` bindings the only provider path in ordinary CI and
generated previews by default. Inject fake clock, IDs and data. CI runs with no live credentials and
deny-by-default vendor egress, with allowlisted local fakes and test databases. Run shared adapter contract
cases and service integration against the same approval, storage and authorization interfaces used in
production. Include stale approval, denied approval, cross-app credential lookup, duplicate request/event,
unknown outcome, mode isolation and unsupported capability combinations. The test suite should fail on an
accidental live transport. Use each section's vendor sandbox or explicitly isolated staging check for separate,
opt-in provider validation. Expo push has a development-project check that targets real test devices, so keep it
outside ordinary CI.

**Build order recommendation.**

1. **Notifications.** Deliver the first end-to-end path from App Chat install to inbox and preference UI, with
   Expo push delivery after approval and a fake provider in Preview. Integrate email next through Jini mail
   using the transactional subset of messaging. Use existing app-user IDs or a minimal Jini member session
   binding for the pilot. All-GDate demonstrates native permission, installation token collection and server
   fan-out, and Tovu demonstrates host-composed outbox workers. This pilot establishes the package exports,
   plugin setup, scoped Secrets, card and worker patterns before money moves.
   [All-GDate Expo push client](../../../../All-GDate/notifications-example/usePushNotifications.ts) ·
   [All-GDate push fan-out](../../../../All-GDate/GDate-test/supabase/functions/push/index.ts) ·
   [Tovu outbox worker](../../../../Tovu/apps/website/src/contracts/core/events/outbox-worker.ts)
2. **Payments.** Ship one-time Stripe hosted Checkout against a Jini commerce backend for an eligible product.
   Require signed event settlement, server-approved checkout, pending/reconcile behavior and a verified receipt
   before live enablement. Next extend commerce for refunds and subscriptions, and add Square and native
   StoreKit/Play Billing according to the first app's products. Keep providers with unfinished capabilities
   visibly unavailable. Validate at least one React and one Expo/linked app binding, as well as the deployed
   backend, before calling the reusable setup complete.

3. **Accounts and uploads.** After the two pilots, prioritize full accounts and private uploads on a deployed
   backend. Continue standalone messaging for identity and receipts, settings for general app scaffolds, and
   sync, moderation, analytics and maps as the next apps need them.
4. **AI.** With `/accounts` and `/uploads` in place, build fake Preview and proxy-backed text, images and
   bounded document/video attachments. Bind `/moderation`, consent and spend controls before live
   enablement. Add Expo Go push-to-talk and clip playback, then ship full-duplex voice on web and Expo
   development builds after the interview-coach eval and physical-device audio checks. Enable direct
   provider media only after verifying the controls for the selected account and transport.

## Open questions for the owner

1. Which app is the first pilot, which platform ships first, and does it sell physical services, digital
   access, or both?
2. Where should Jenzi provision the first hosted app backend, including its durable DB, workers, authenticated
   API, callback origin and app Secrets binding?
3. Can the owner approve tightly scoped rules for routine user-triggered checkout and transactional messages at
   activation, with per-action cards for agent/operator sends, charges and refunds?
4. Which providers should be available in the first live pilot after Expo push and Stripe? Can restricted
   publishable client keys be distributed for SDKs that require them?
5. What retention and account-deletion policy should the first app apply to purchase history, moderation
   evidence and support cases?
6. Should the interview coach ship first with push-to-talk in Expo Go, live voice on web, or live voice on
   iOS/Android development builds? Which provider accounts, regions and per-user/app spend limits can it use?
7. Which AI attachment formats, recording and transcript retention periods, age groups, and moderation
   rules should the pilot support? Which app-owned tools, if any, may the coach call?

## Handoff

The inputs were the job brief, current Jini capability index and owning package contracts, Jenzi's plug-in,
guidance, Secrets and app backend bindings, read-only examples from All-GDate and Tovu, and official Expo and
AI provider documentation reviewed on 2026-12-11. The design delivers eleven module contracts, the shared
provider and approval model, and a notifications-first rollout. The main implementation risks are
provisioning an authenticated deployed backend, preventing duplicate financial or
message effects, and representing provider limitations accurately in the app. For `/ai`, verify device audio
latency, echo and interruption, enforce quota and moderation across each media path, and validate media
retention and deletion with each vendor. Keep user files and model output inside the app-agent trust boundary
even when they request a tool. Suggested next assignee is the Jenzi shell and app-backend maintainer for the
notification pilot, with the Jini commerce maintainer owning
payment-provider and ledger extensions and the app-backend maintainer owning the `/ai` pilot after its
dependencies. [Original job brief](../../codex-jobs/app-modules-design-1211.md) ·
[`/ai` job brief](../../codex-jobs/app-modules-ai-design-1211.md) ·
[Jini capability index](../../../../Jini/CAPABILITIES.md)
