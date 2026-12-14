# App factory starter design, revision 2

The first app is the existing **Linked Board** created through `apps.create`. Select **Ledger** for a fresh web face. Keep Original, Console and Pinboard available. An explicit valid choice wins over the default. Unknown values fall back to Ledger. Layout selection belongs to the face. Changing the web layout must leave the Board revision, shared theme, tasks, account, route and the phone UI unchanged. Keep the existing native controls and use the shared theme tokens for the phone face.

This revision supersedes the [initial proposal](app-factory-starter-savant-design.md) and incorporates the [review](app-factory-starter-review.md) and [synthetic slice brief](app-factory-starter-slice-1.md). The reference implementation on `jenzi/linked-starter-capabilities-reviewed` at `3842b5f` is separate from the two delivery branches. Use it to locate the proposed interfaces. Its resume and account-switch behavior needs the corrections below before adoption.

## Composition and substitution

Generate only the faces requested by the owner. Keep the domain rules, reducer, field errors, intents and transport interfaces in `examples/linked-task-list/core/`. Wire adapters through `core/app/dependencies.ts` and each face's `src/adapters.ts`. Platform imports belong to the faces. The shell owns trusted services, migrations, secrets and user identity. A generated app receives scoped operations and safe results. Never copy test principals, service credentials, database drivers or fixture repositories into the generated bundle.

| Capability | Stable contract | What the host can replace | Compatibility check |
| --- | --- | --- | --- |
| Navigation | Board and Board item intents, current snapshot, navigate, replace, back and subscription disposal | Web hash/history or native Linking and stack | The same item is selected exactly once per transition |
| Forms | Normalized task input, field errors and typed submit outcome | Web or native rendering and the injected Board transport | Invalid input gives the same field errors in either face and at the host |
| Roles | A scoped read or command for an authenticated principal | Synthetic identity registry or an approved Jini member binding | A denied or foreign request cannot mutate a record or receipt |
| Storage | Scoped read, conditional atomic commit, receipt lookup and scoped clear | Memory or SQLite fixture, later a separate host adapter | Lost responses, restarts and races have equivalent outcomes |

The eleven Jini capabilities use separate, opt-in package entries. They can consume these bindings without choosing the app's router or database. A web-only starter must install without native peers. Add Face preserves existing files and unrelated dependency pins, records its own rollback state and refuses unsupported legacy layouts before writing.

## 1. Navigation and deep links

The pure parser yields a Board intent or a typed failure. Accept `/board` and `/board/item/<id>` under the bound app base. Limit the raw reference to 2,048 characters and the item ID to 128 allowed characters. Split authority, path, query pairs and fragment before decoding individual components once. Reject invalid escapes, repeated decoded keys, encoded delimiters, traversal, controls, credentials, unknown routes and foreign authorities. A return target is an internal intent. Redirect exchange requires a separate service with a configured origin and single-use, expiring state.

On web, use a same-document hash so refresh works at the static Preview origin. Preserve unrelated in-page anchors. On mobile, accept the bound scheme and authority. Enable the Expo Go development prefix only for the bound development origin. Subscribe before reading the initial link. A valid warm event or a local navigation supersedes a pending cold read, even when the route already matches. Invalid input leaves the last good snapshot intact.

Compare the screen and item ID after parsing. Raw URL spellings and object key order have no effect. A resume can reattach a view to the current snapshot without reading the launch link again or pushing another screen. Back from a directly opened item returns to Board. The same item can be opened again after Back. Unsubscribe on disposal. Tests must count actual transitions and preserve the whole ordered event history.

## 2. Forms and validation

Use the existing Board add action and the title rule in `core/logic.ts`. Trim once and require 1–100 characters. The host repeats shape and title validation before computing a command fingerprint. Preserve draft text on errors and associate each field error with the visible input. Web and phone share validation while retaining their own focus and accessibility behavior.

Treat committed, invalid, denied and conflict as distinct outcomes. On a lost response, show an unknown outcome and reconcile using the same request key on a host that supports idempotency. A changed command needs a new key. Never replay an ambiguous write automatically through the ordinary Preview endpoint. CMS-defined forms use the Jini CMS forms service. The Board uses its own domain contract.

## 3. Roles and scope

The trusted host derives the principal, app, environment, allowed operation and accessible resources from the authenticated session. Ignore caller-supplied privilege claims. Check access again inside the commit. Return a permission refusal for a known scope and an opaque missing result for a foreign one. Authorize a receipt lookup just like a write. Keep local App Admin owner-only.

For the demonstration, use a synthetic writer, a read-only principal and a separate app. A paused submit retains its original scope generation. Switching accounts or clearing that scope invalidates the generation before any pending result can update state. A late response must not repopulate a cleared Board. Real member sessions and grants belong to the trusted host. The generated client never grants itself a role.

## 4. Storage and migrations

Commit the Board change, its revision, normalized command fingerprint and replay receipt in one transaction. Scope request keys by app, environment, principal and operation. Bound the request key to 128 characters. A duplicate with the same content returns its original item ID and revision. Different content under that key conflicts. A losing writer re-reads the winning record and receipt before deciding whether to retry. A partial write must leave neither an orphan item nor a false receipt.

Run the same contract against memory and a temporary SQLite file. Reopen SQLite across an additive v1-to-v2 migration and read pre-migration items and receipts. Clear only the selected scope. Keep SQLite migrations in the adapter. A browser binding must own the transaction lifetime. Expo SQLite is opt-in. Durable offline replication, storage of sensitive data, Postgres migration and production member sign-in each require separate acceptance. Device builds use Expo's cloud first.

## Acceptance and release evidence

1. Create a Both app through the usual shell entry point. Verify the generated source inventory, the Ledger fallback and explicit alternatives, and that no trusted fixture code ships. Check one-face generation, Add Face in both directions, rollback and web dependency isolation.
2. Add a valid item and reject a blank and an oversized title from both faces. Bypass the client and require an equivalent host refusal. Open the saved item via web refresh and a native link. Check malformed URLs, a cold/warm race, duplicate deliveries, resume, Back and a later revisit.
3. Repeat the writer, reader, foreign app, duplicate, changed-payload, interruption and scoped-clear cases against both repositories. Pause a submit across account change and across clear. Compare records and receipts independently of UI state.
4. Record the exact tested commit for each shell, browser, typecheck and Android/iOS bundle check. Bundle success alone cannot establish device delivery, authenticated redirects, live replication or hosted member access. Keep those claims separate until the corresponding entry point runs.
