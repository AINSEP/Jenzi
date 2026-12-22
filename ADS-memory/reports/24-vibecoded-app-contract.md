# 24 — Vibecoded app ↔ Zana contract (domain-agnostic adapters)

Date: 2026-09-24 · Source: owner conversation in a Tovu session (tovu-21) · Status: IDEA / DRAFT — not started.
To review later with Codex. Builds on report 22 (`22-admin-extension-points.md`); check it against 22's open decisions.
Companion (more Tovu-side detail): `Tovu/ADS-memory/reports/2026-09-24-zana-admin-adapter-plan.md`.

## Owner decisions so far

1. **Zana admin is its own project.** It started as a copy of Tovu admin; Tovu was only an example of what it looks like.
   Not a shared shell with Tovu.
2. **Flow: vibecoded app → Zana (admin + server) → Jini.**
3. **The app talks ONLY to Zana.** No `@jini-ai/*` imports or types in the app. Jini is Zana's internal detail;
   Zana's own adapter converts to Jini. Swapping or changing Jini touches no app.
4. **The contract is domain-agnostic** — care app, accounting UI, tire shop, restaurant all use the same shape.
   Domain words live only in each app's manifest data, never in the contract.
5. Nothing is being built now.

## Shape

```
vibecoded app ──HTTP/JSON (Zana contract)──► Zana server ──► Jini (hidden)
 React | Vue | Angular | anything                └► Zana admin (screens generated from the manifest)
```

Two-way:
- **App → Zana:** sign-ups, payments, app data changes show up in Zana admin.
- **Zana → app:** disabling a member, changing a price, editing a row in admin changes what the app does.

## The contract (sketch)

**1. Manifest** — the app serves `GET /zana/manifest.json`:

```jsonc
{
  "zana": 1,
  "entities": {
    "client": { "label": "Clients", "title": "fullName",
      "fields": { "fullName": "text!", "phone": "text", "carePlan": "json", "familyId": "ref:member" } },
    "visit": { "label": "Visits", "title": "summary",
      "fields": { "summary": "text!", "clientId": "ref:client!", "startsAt": "datetime!",
                  "status": "choice:scheduled|done|missed", "paid": "boolean!" },
      "actions": ["list", "get", "create", "update", { "id": "complete", "label": "Mark done" }] }
  }
}
```

(`!` = required, `ref:<entity>` = reference, `member` is a Zana built-in.)

Same shape, other domains:

```jsonc
// tire shop
"tire":    { "fields": { "size": "text!", "brand": "text", "price": "money!", "stock": "integer" } },
"job":     { "fields": { "vehicleId": "ref:vehicle!", "status": "choice:booked|in_bay|done", "due": "datetime" } }
// restaurant
"dish":    { "fields": { "name": "text!", "price": "money!", "photo": "image", "allergens": "json" } },
"order":   { "fields": { "table": "integer", "items": "json!", "status": "choice:open|served|paid" } }
// accounting
"invoice": { "fields": { "clientId": "ref:client!", "total": "money!", "dueOn": "date", "status": "choice:draft|sent|paid" },
             "actions": ["list", "get", "create", { "id": "send", "label": "Send invoice" }] }
```

**2. Standard endpoints** the app implements:

```
GET    /zana/entities/:entity?limit=&cursor=   → { rows, nextCursor }   (keyset cursor, not offset)
GET    /zana/entities/:entity/:id
POST   /zana/entities/:entity
PATCH  /zana/entities/:entity/:id
DELETE /zana/entities/:entity/:id              (only if "remove" is in actions)
POST   /zana/entities/:entity/:id/actions/:actionId
```

**3. The five generic pieces**

| Piece | Covers |
|---|---|
| Field kinds | text, number, money, date/datetime, boolean, choice, reference, image/file, json |
| Actions | list/get/create/update/remove + custom buttons that call the app |
| Views | table + detail form first; calendar/board later, picked from field kinds |
| Zana built-ins | members/login, payments, media, email — never re-implemented by the app |
| Events | Zana → app webhooks (`member.created`, `payment.succeeded`); app → Zana "data changed" |

**4. Login and payments:** the app redirects to / embeds Zana-hosted sign-up, login and checkout; it only sees Zana URLs.
Optional convenience kits (`@zana/app-sdk/react|vue|angular`) just save typing; the HTTP contract is what's required,
so any language/framework works.

## Zana side

- One generic adapter, written once: reads the manifest → builds Jini `AdminEntityDescriptor`s → implements
  `AdminEntityPort` (list/get/create/update/remove?) as HTTP calls to the app. Registered per project via
  `createAdminEntityRegistry`. Zana admin's existing `entities` panel renders it (proven on `apps/admin/src/dummy-recipes-app/`).
- **Gaps vs Jini** the adapter must bridge (or Jini gains later): Jini field kinds are only
  text/integer/real/boolean/datetime/relation/json — no **choice/enum, money, image/file**, and no **custom actions**.
  E.g. money → integer cents + currency; choice → text validated by Zana.
- Per-app tokens held server-side (report 22 proposes `/api/sites/:siteId/data/*`).
- **Payments admin needs building:** `@jini-ai/admin/core` has 16 fixed ports but none for payments; Zana admin's
  Payments is static and Orders/Products/Subscriptions/Billing are placeholders. Jini `capability-providers` has
  Stripe + JWT-auth adapters to build on.
- **Members shim:** Zana's Members screen uses a local drifted `MembersPort` (envelopes + `workspaceId`), so the dummy
  app needed `wire-into-members-screen.hooks.ts`. Fix before real apps depend on it.
- **App code in admin:** v1 = data + manifest only; the app's JS never runs in Zana admin. Later, custom screens only via
  a sandboxed cross-origin iframe + postMessage (Tovu ADR-025 model).

**2026-12-22:** the owner decided that live apps keep their data in Jenzi's own storage.

## Facts found (2026-09-24 research, two passes; verify before relying)

- Zana `apps/vibecoding/` is the coding workspace (renamed from studio) — not the place for this contract.
- Zana admin data is mocked (`apps/admin/src/lib/api.ts` `request()` → `mockRequest`).
- Possible contradiction: `apps/desktop/src/project-contracts.ts:86-87` says `/admin` answers 501, while
  `apps/server/src/admin-routes.ts` proxies it. Unchecked which is live.
- `@jini-ai/admin/react` has primitives only (no AdminShell).
- `@jini-ai/cms` owns media + entries/content-types behind ports, ships no DB adapters, reserves `post`/`page` as legacy
  keys; posts/pages still live in Tovu.

## Open questions (for the Codex review)

1. Manifest format: short strings (`"text!"`, `"ref:client"`) vs full JSON objects? Versioning rules for `"zana": 1`.
2. Where the contract spec + validator live (a Zana package?), and a conformance test an app can run.
3. Auth between Zana server and the app's endpoints (per-app token, signing webhooks).
4. How custom actions report results/errors back to the admin.
5. Regulated domains (e.g. health data/HIPAA for the care app): what Zana must provide (BAA-capable hosting, audit log).

## Owner direction: shared code goes to Jini (2026-09-24)

Tovu = the CMS product, Zana = the vibecoded-app product; everything both use is abstracted into Jini. Zana reuses
Tovu code, so Tovu pieces Zana needs move to Jini first (not copied into Zana). The app contract above stays Zana's
own even though Zana is built on Jini.

Candidates to move Tovu → Jini (from the research; not yet sized):
- **Members + login backend** (Tovu `apps/website/src/features/members`, `identity`) — Zana built-in sign-up/login.
- **Commerce/Stripe checkout + webhook inbox** (Tovu `features/commerce`) — Zana built-in payments; pair with Jini
  `capability-providers` Stripe adapter.
- **Admin shell + generic panels** (users, roles, settings, media, trash, ai-assistant, observability…) — Jini
  `@jini-ai/admin/react` has primitives only today. The 72 per-feature `*-port.hooks.ts` / `*-dependencies.hooks.ts`
  pairs are the seam.
- **Three admin→website aliases** (`@tovu/theme-layout`, `@tovu/publish-content-ui`, `@tovu/embed-marker`); Zana
  currently copies them.
- **Posts/pages/forms/widgets into `@jini-ai/cms`**, plus real storage adapters — only if Zana apps need content.
- Prior measurement: `Tovu/ADS-memory/reports/refactors/2026-08-02-zana-portability-measurement.md`
  (21 server modules portable, 11 blocked, min-cut 6 edges) — re-measure, it is from August.

## REQUIREMENT: feature slicing for tree-shaking and smaller apps (owner, 2026-09-24)

Owner: "we def need to have feature slicing in the modules for tree shaking and smaller apps."
Example: all content goes into `@jini-ai/cms`; Zana uses only forms and must not ship posts, pages or Tiptap.

Checked 2026-09-24:
- cms already uses per-feature subpath exports (`./media`, `./entries`, `./navigation`, …) and declares
  `sideEffects: ["./dist/identity/permissions.js"]` only (`Jini/packages/cms/package.json:33-35`).
- Tovu `features/forms` imports no post/pages/Tiptap code; it depends on `@jini-ai/cms/core` plus Tovu
  `#src/contracts/core/{rate-limit,events,commands}` — those must move to Jini with it.
- cms has no Tiptap dependency; Tiptap lives in Tovu admin's post/page editors.

Rules:
1. **One subpath per feature**: `cms/posts`, `cms/pages`, `cms/forms`, `cms/widgets`, … No catch-all barrel that
   re-exports every feature.
2. **Heavy editor deps optional**: Tiptap as an optional peer dependency or its own `cms/editor` entry, so installing
   cms doesn't install it.
3. **No import-time side effects**: register permissions/coercers when the host enables a feature, not at module load
   (today's global `registerPermission` pattern breaks this).
4. **No cross-feature imports**: forms never imports posts; shared bits go in `cms/core`.
5. **Admin slices the same way**: the Forms panel must not import the rich-text editor; each admin panel is its own
   entry.
6. **Enforce with a guard test**: build a forms-only bundle and fail if `posts`, `pages` or `@tiptap` appear in it.
   Without it, one stray import silently pulls everything back.

Server side: Node doesn't bundle, so slicing there is about install size and dependency weight — rule 2 still matters.

## Does Jini need an adapter like the apps do? No (2026-09-24)

- **Apps get an HTTP contract because of a hard boundary:** separate programs, any language, not controlled by Zana.
- **Jini is a library, linked in-process** by Zana and Tovu. It already works the other way round: Jini packages
  define ports ("I need media storage", "I need a payment provider") and each host plugs in adapters (its DB, file
  storage, Stripe keys).
- **Jini already has an adapter layer for outside services:** `@jini-ai/capability-providers` (Stripe, JWT auth,
  storage).
- **Each host keeps ONE boundary to Jini:** in Zana, only the server composition/wiring and the manifest→Jini adapter
  import `@jini-ai/*`. A Jini change is fixed there and never reaches an app. No extra adapter layer inside Jini.

```
app ──(Zana HTTP contract)──► Zana ──(direct imports, one boundary)──► Jini ──(its own ports)──► Stripe / DB / S3
```

## NEXT: stress-test in a debate

Owner: we will stress-test this concept in a multi-model debate (`/debate`, external peer LLMs) before building.
Scope: the whole report — app-only-talks-to-Zana contract, domain-agnostic manifest, Zana→Jini boundary (no Jini
adapter layer), Tovu→Jini moves, feature slicing rules, plus the open questions above.
