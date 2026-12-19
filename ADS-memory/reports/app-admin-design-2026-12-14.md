# App admin for Jenzi

**Owner review draft · 14 December 2026 · Design only**

## Recommendation

Keep People, Content, Database and App settings under the selected app. Use Supabase for the first hosted backend. Let a creator start offline, inspect the data source on every page and connect a hosted project when they need shared accounts or data. Keep the existing Soon labels and local behavior until the owner approves implementation.

A creator building a reading club could draft a post offline, attach a cover, connect a development project, invite two members and schedule a reminder. Before sending, the review would show the app, environment, audience count, local time, time zone and final text. The creator could still use the reader offline on a train. Publishing a post and sending a reminder are separate decisions.

## What exists today

The [local backend](../../features/app-backend/src/server/index.ts) already opens a private SQLite store per app for supported React web projects. The [store](../../features/app-backend/src/server/store.ts) and member site remain available for local work. A desktop database cannot by itself give a phone access to the same data. The [app navigation](../../apps/shell/src/composition/app-nav/hooks.ts) already reserves the four sections. Preserve existing user IDs, content and access rules when introducing an adapter. A first connection must never upload local records automatically.

## What the owner sees

Each page identifies the app and environment, and shows Local, Connected, Offline, Needs credentials or Unsupported. The last successful refresh appears next to cached data. Changing the app or environment cancels pending reads, clears selections and invalidates open confirmations.

| Section | First useful actions | Permissions and limits |
| --- | --- | --- |
| People | Configure sign-up and login methods, invite a member, see verified status and last sign-in, revoke sessions or disable access. | Separate Jenzi operators from app members. Start with owner, editor and member roles. Only owners grant roles or change login policy. Show confirmation before revocation and protect the last owner. |
| Content | Upload and browse media with alt text and renditions. Create, preview, revise, publish and unpublish posts. Schedule, cancel and inspect push notifications. | Editors can draft. Publishing, bulk sends and deletion require specific grants. Check references before deleting a file. Signed previews expire. |
| Database | Select an allowed schema and table, inspect types and keys, filter columns and page through rows. Display the active vendor and data source. | Read-only first. Mask sensitive fields and exclude auth internals and credential tables. The server validates fields, filters and sort keys. Arbitrary SQL and schema changes are outside the first release. |
| App settings | Choose local or hosted storage, connect an environment, select credential references and edit defaults such as locale, time zone and notification policy. | Only the owner can rebind a project. Verify project identity and permissions before saving. Preview the effect of replacing or disconnecting a backend. |

## One backend interface

Register adapters by provider ID using `@jini-ai/core/provider-registry`. The shell resolves a single app backend for the authenticated actor, immutable app ID, selected environment and current binding revision. Derive this context on the server. A guessed app ID, a client-selected role or a model instruction never grants access.

The interface returns a capability list and provides operations grouped by People, Content, Database and App settings. Common requests carry the expected revision for edits, an operation ID for retried writes and cancellation. Responses carry scoped IDs, a revision, a cursor when paged and a redacted outcome. Distinguish unsupported operations, lost access, an offline provider, stale data and validation errors so the UI can offer the right recovery. Reject stale confirmations before any provider call.

| Adapter | Proposed mapping | Boundary |
| --- | --- | --- |
| Existing local service | Web member accounts, content and per-app SQLite | Preserve current eligibility, data directory and stop/start controls. |
| Supabase first | Auth, Postgres, Storage and a server-side worker | Show schemas, relations and policies in the Postgres browser. Keep privileged operations on a trusted server. |
| Firebase later | Authentication, Firestore and object storage | Browse collections and documents using native cursors. |
| Neon later | Postgres with separately selected auth, media and delivery providers | Expose just the capabilities configured for that project. |
| AWS later | Explicit identity, object storage and database bindings | Scope every binding by account, region and resource. Use the selected database's own browser. |

Use the same domain operations for all supported adapters. Swapping a provider changes the binding and the available operations. Moving data is a separate, explicit migration. Prepare an export, map member and record IDs, reconcile counts, permissions and asset hashes, freeze writes briefly, then switch the binding with a revision check. Keep the previous binding and backup until the owner accepts the result. After new writes begin, reconcile the write journal before switching back. Require reauthentication where login identities cannot migrate safely.

## Data and credential boundaries

- **Jenzi host.** Use [Secrets](../../features/secrets/src/server/index.ts) and `@jini-ai/platform/secrets/credential-sets` for named fields. Store references by app, environment and purpose. A global credential requires an explicit binding. Fail closed if a binding disappears or points to a different project. Keep keys out of generated source, messages, logs, screenshots and exports. Show a redacted connection test and reconnect action.
- **Hosted project.** Use a separate development binding and production binding. Keep [Supabase user administration](https://supabase.com/docs/reference/javascript/auth-admin-listusers) server-side. Check app grants before any privileged call. Enable [row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security) and narrow grants for exposed tables, with app, membership and ownership checks. Verify denial with two apps and two members, including storage access.
- **Device.** Give each phone app its own [Expo SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/) database. Partition local rows and queued changes by account, environment and backend identity. Use transactions for schema upgrades, drafts and the outbox. Keep session material in platform secure storage. On sign-out close the account partition and remove private cached rows according to policy. Ask before discarding unsynced drafts. Never sync the database file itself.
- **Offline edits.** Queue record changes with a stable mutation ID and base revision. Revalidate access on reconnect. Apply server acknowledgements and the next cursor atomically. Deduplicate retries, retain tombstones and show conflicting content side by side. A deleted membership stops synchronization. Owner grants, public sends and account changes require an online check.

## Reuse and notifications

Use `@jini-ai/user-management` for existing identity, session and role controls where the contract fits. Map vendor subjects to app-local member IDs and leave login credentials with the identity provider. Reuse `@jini-ai/cms/media` for media records, renditions and blob lifecycle. Keep the existing typed entry model for posts. Evaluate `@jini-ai/rn-app-modules` settings, sync and notifications subpaths against the steward's published version before adoption. The [Jini module inventory](https://github.com/AINSEP/Jini/tree/614bc29b69214f0b97c8051e50e8301383840b5d/packages/rn-app-modules) describes an inbox and preferences. A delivery service is still required.

The scheduler belongs on a trusted host that can run while the desktop is closed. Store the original time zone, resolved UTC instant, post revision, audience rule and consent policy. Reject ambiguous clock changes until the owner selects an instant. At send time recheck the post, audience, opt-outs and cancellation. Record one idempotency key per scheduled occurrence and recipient. Track queued, provider accepted, failed, expired and cancelled states separately. Retry transient failures with a bound, quarantine invalid tokens and avoid a duplicate send after an uncertain provider response. A provider acknowledgement alone cannot prove device delivery.

## Comparison with Lovable and Supabase

[Lovable’s built-in backend](https://docs.lovable.dev/features/cloud) provides database, auth, storage and functions inside the builder. With [a separate Supabase project](https://docs.lovable.dev/integrations/supabase), the creator owns the project and uses the Supabase dashboard for backend administration. Jenzi should borrow the short path from an app idea to connected accounts and content. For this personal factory, keep routine admin actions inside Jenzi even with an owner-managed project, link out for advanced vendor operations, and make offline phone storage and the current environment visible. The extra cost is maintaining provider adapters and verifying migration behavior. Limit the first hosted implementation to Supabase.

## Decisions before building

1. Approve the initial scope of an owner-connected Supabase development project, retaining local web projects and device-only phone use.
2. Approve read-only database browsing and an explicit owner confirmation for publishing or scheduling sends.
3. Select a trusted scheduler and push transport before enabling delivery. Keep the scheduler unavailable until delivery, opt-out and retry behavior have been verified.

After approval, prove the adapter contract with isolated fixtures first. Acceptance requires zero cross-app or cross-environment reads, unchanged records after a failed connection, correct logout and offline replay, no duplicate pushes on retries, and a reversible migration rehearsal. No backend, credentials, notifications or production resources are provisioned by this document.
