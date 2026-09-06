# Admin Extension Points — Three Surfaces, Which One "HTTP Routes" Answers, and Why Two of Them Already Exist

- Agent: Software Architect (Execution)
- Date: 2026-09-05
- Question, in the owner's words: *"for the admin in general it needs extension points... you know
  what it needs? I think it needs HTTP routes. But would that even work for a front end app trying
  to talk to its admin?"*
- Settled context this builds on: `21-multi-site-architecture.md` — one admin shell, one process per
  site, one site = one app, **sites are customer code** (Q3, decided 2026-09-05).
- Status: design only. **No implementation code was written.** `/Users/la/Programming/Tovu` and
  `/Users/la/Programming/Jini` were read strictly read-only; nothing there was modified, built, or
  run.

**Short answer: "HTTP routes" is the right answer for exactly one of the three surfaces, and it is
the one that already exists. It is the wrong answer for the admin's own extension points, and it is
actively dangerous as an answer for the third — a front-end app must not talk to the admin, and the
admin must not be extended with customer code.**

---

## Sampling notice

**Read in full:** Jini `packages/admin/src/core/ports/plugins.ts`, `core/manifest/types.ts`,
`core/manifest/rules.ts`, `core/index.ts`; Zana `apps/server/src/sandbox-routes.ts`, `main.ts`,
`apps/admin/vite.config.ts`, `apps/admin/src/entity-registry.ts`,
`apps/admin/src/features/entities/hooks/entities-port.hooks.ts`,
`entities-dependencies.hooks.ts`, `apps/admin/src/features/sites/hooks/sites-port.hooks.ts`,
`sites-dependencies.hooks.ts`, `apps/admin/src/nav.ts`, `apps/admin/src/lib/site-url.ts`; Tovu
`sites/README.md`, `apps/website/src/features/plugin-runtime/manifest.ts` (1–110, hook/field
vocabulary), `hook-registry.ts` (1–45).

**Read in part:** Zana `apps/server/src/security.ts` (1–160 — probe paths, origin allow-list
rationale, hardened surface; function inventory by grep for the rest);
`apps/admin/src/lib/api.ts` (1–80, 1690–1775, 2975–3015); `apps/admin/src/lib/mock-backend.ts`
(1–60, sites routes); `apps/admin/src/panels.tsx` (1–140); `apps/studio/src/data/chatTransport.ts`
(160–257); `apps/admin/src/features/entities/EntityIndex.tsx` (1–60);
`apps/admin/src/dummy-recipes-app/entity-ports.ts` (1–60); Jini
`packages/admin/src/core/ports/entities.ts` (1–120), `react/index.ts` (1–60),
`react/components/Sidebar.tsx` (112–140); report `21-multi-site-architecture.md` (§0, §3, §7.3,
§7.4, §10, §11).

**Not read:** Jini `core/entities/rules.ts` internals (`eraseEntityPort`'s validation walk — its
contract is stated by both callers, which bounds the claims I make about it); Tovu's
`plugin-runtime/loader.ts` / `capability-sdk.ts` beyond a route-registration grep; Zana's
`features/entities/EntityList.tsx` / `EntityDetail.tsx` render internals (I checked them for
`dangerouslySetInnerHTML` and read the index screen, which is what my claims rest on).

**Confidence:** Surface separation **High**. "Server routes already exist" **High**. "Admin UI
extension points do not exist" **High**. "The entity registry is the de-facto extension point"
**High**. Site-API shape **Medium-High** — the constraints are all evidenced, the specific token
design is a recommendation, not a discovered fact. The `Sidebar` icon XSS sink is **evidenced as a
raw-HTML sink**; whether it is *exploitable* wants a Security Agent pass, flagged in §5.3.

---

## 0. Four corrections before anything else

The brief's working answer was right about the shape and wrong about the state of the code in two
places that change the recommendation.

### 0.1 The admin is not "calling three endpoints the server does not serve." It is not calling the network at all.

The brief's framing implies a client wired to a transport with three gaps in it. That is not what is
there. `api.ts`'s single fetch seam does not fetch:

```ts
// apps/admin/src/lib/api.ts:1710-1712
async function request<T>(path: string, init?: RequestInit, onOk?: (res: Response) => void): Promise<T> {
  return mockRequest<T>(path, init, onOk);
}
```

`api.ts:1697-1698` says why in as many words: *"None of that machinery has anything to talk to here:
Zana has no Tovu backend anywhere near it."* Every one of that file's ~180 `api.*` methods funnels
through it into `lib/mock-backend.ts`, whose own header (`:1-6`) confirms the strategy.

And the three sites routes **are** served — by the mock, at `mock-backend.ts:721-723`, including a
fixture that reports `switchingEnabled: true` and a `restartRequired` activation. So the Sites screen
is not broken; it is honestly wired to a fixture.

Two more facts close it: `apps/admin/vite.config.ts` (whole file, 47 lines) declares **no `proxy`
block** — so even a real `fetch` would resolve against Vite on :5373 — and `security.ts:103-107`
records that as a deliberate decision on the server side:

> **:5373 (admin) is deliberately absent.** `apps/admin/vite.config.ts` sets `port: 5373` and
> declares **no `proxy` block**, so admin is not a client of this daemon […] Add
> `'http://localhost:5373', 'http://127.0.0.1:5373'` in the same change that adds admin's `/api`
> proxy, not before.

**Why this correction matters rather than being pedantry:** "serve three endpoints" is a
half-day task that leaves the admin exactly as disconnected as it is now, because nothing would call
them. The actual gap is a transport, a proxy, and an origin allow-list entry — and that entry has a
security consequence (§5.1) that three endpoints do not. §6 is built on the corrected version.

**The three endpoints, exactly, since the brief asked.** `BASE = "/api/admin/v1"` (`api.ts:6`),
`WORKSPACE_ID = "workspace-local"` (`api.ts:4`):

| Method | Full path | Declared at |
|---|---|---|
| `GET` | `/api/admin/v1/workspaces/workspace-local/system/sites` | `api.ts:2988` |
| `POST` | `/api/admin/v1/workspaces/workspace-local/system/sites` | `api.ts:2993` |
| `POST` | `/api/admin/v1/workspaces/workspace-local/system/sites/:name/activate` | `api.ts:3002` |

### 0.2 There ARE genuinely unserved calls in the admin — just not these ones

Nine call sites bypass `request()` and use raw `fetch()` against same-origin :5373, where nothing
answers: `components/AssistantDock/hooks/AssistantDock.hooks.tsx:838,867,901`,
`lib/assistant-chats.ts:55,75,87,97,106`, `features/plugins/installed-skills-composer-source.ts:129`,
`features/plugins/tool-catalog-composer-source.ts:133`, and
`features/seo/hooks/sitemap-dependencies.hooks.ts:22` (via `siteUrl`, which in DEV points at
`https://localhost:3000` — `lib/site-url.ts:13-17`). These are the real dead calls. Worth knowing
before anyone concludes "the admin's network layer works except for sites."

### 0.3 `AdminExtensionsPort` — the brief was right, and it is not close

```ts
// Jini packages/admin/src/core/ports/plugins.ts:56-59
export interface AdminExtensionsPort {
  listPlugins(): Promise<readonly AdminPlugin[]>;
  setPluginEnabled(id: string, input: { enabled: boolean }): Promise<AdminExtensionEnabledResult>;
}
```

Two methods: enumerate, and toggle. The DTO (`:28-47`) carries `id`, `name`, `version`, `source`,
`tier`, `status`, `enabled`, `errors` — metadata *about* something already installed by other means.
Nothing in this port contributes a route, a panel, a field, a menu item, or markup. It is the
management surface for an extension mechanism that lives elsewhere. **Confirmed: a listing and
enable/disable UI, not an extension mechanism.**

### 0.4 But the admin DOES already have an extension mechanism — and it is not the one anyone was looking at

This is the finding that changes the recommendation, so it gets its own section (§3).

---

## 1. The three surfaces, separated

The brief's central move is correct and is most of the answer: three unrelated questions are wearing
one sentence. Named precisely, with what exists:

| # | Surface | Question it answers | Status |
|---|---|---|---|
| **1** | **Server route extensions** | How does product/capability HTTP surface get added to Zana's daemon? | **Exists, working, in use** |
| **2** | **Admin UI extension points** | How does a customer's app get *screens* inside Zana's admin? | **Partly exists — and the part that exists is the safe part** |
| **3** | **The site API** | How does a running customer app read and write its own data? | **Does not exist. Must be built. Is not surface 1 with CORS relaxed.** |

"HTTP routes" is the correct answer for **surface 1 only** — where it is already the answer — and is
the correct *transport* for surface 3, whose hard part is not the transport at all. It is the wrong
answer for surface 2, and §3 explains why the right answer there is data, not routes.

---

## 2. Surface 1 — server route extensions. Already solved; nothing to invent.

`createLocalNodeDaemon` takes `httpExtensions`, and `main.ts:158` uses it:

```ts
// apps/server/src/main.ts:151-162
const daemon = await createLocalNodeDaemon({
  dataDir, packs: [], port, resolveRunInput,
  capabilities: hardenedDaemonSurface.capabilities,
  features: hardenedDaemonSurface.features,
  httpExtensions: [sandboxRoutes.extension],
  onShutdown: () => sandboxRoutes.stop(),
});
```

`sandbox-routes.ts` is a complete worked example of a product capability mounted through that seam —
five routes (`:326`, `:333`, `:352`, `:365`, `:396`), a teardown handed back for `onShutdown`, and a
file header that states the two properties any future extension inherits (`:15-21`): every route sits
behind the bearer gate, and `req.body` is already parsed.

Two invariants a second extension must not break, both already written down at
`sandbox-routes.ts:16-21`:

1. **Nothing gets added to `OPEN_PROBE_PATHS`.** That list is six paths
   (`security.ts:78-81`) and exists so a liveness probe needs no secret. The header's rule —
   *"Nothing here may be added to that exempt list: `POST /api/sandbox/exec` runs commands as the
   server's OS user"* — is the whole security posture of the seam.
2. **No second body parser.** `express.json()` runs before `onAfterApiRoutes`; a second one is a
   silently-ignored no-op.

**Verdict on surface 1: the owner's instinct is right and already implemented.** If the question was
"should Zana's extension mechanism be HTTP routes on the daemon," the answer is yes, and the answer
shipped. Report 21 §7.3 already specifies what these routes become under N sites.

---

## 3. Surface 2 — admin UI extension points. The crux, and the answer is split.

The brief named the crux exactly right: *"if the admin's own features register through a registry,
third-party registration may be a small step rather than a new subsystem."* The admin has **two**
registration mechanisms, and they give opposite answers.

### 3.1 `AdminPanel` — registry-shaped, but frozen at module import

`AdminPanel` (`Jini core/manifest/types.ts:111-163`) looks like an extension point, and its file
header says so outright (`:6-7`):

> A panel package (Jini-shipped, host-owned, **third-party**, or AI-generated) should need this
> module and nothing else: it has no React, no DOM, no transport, and no knowledge of the shell that
> will mount it.

It has the machinery too. `requires` (`:139-147`) is a capability gate, and `resolvePanels`
(`core/manifest/rules.ts:29-40`) silently drops a panel whose requirements are unmet — *"A build that
includes the payments panel but wires no payments port simply has no payments section."* `permissions`
gates by operator role (`:152-162`, correctly labelled affordance-only). `buildNav` (`rules.ts:67-94`)
derives the whole sidebar from the same array, which Zana consumes at `nav.ts:61-63`.

**But `render` is `TRender`** (`types.ts:121`) — for this host, a React thunk — and Zana's panel set is
a static array of literal imports (`panels.tsx:3-40` imports, `:102` declares
`ADMIN_PANELS: readonly AdminPanel<PanelRenderer>[]`). The codebase states the consequence itself, in
the one place where it bites:

> One sidebar row and one index page rather than a row per entity, because a panel is what
> `buildNav` derives a row from and **panels are frozen at module import**. This is the visible cost
> of registering entities at runtime.
> — `apps/admin/src/features/entities/EntityIndex.tsx:10-13`

So `AdminPanel` is a **manifest format**, not a runtime registry. Third-party registration through it
means loading third-party JavaScript into the admin bundle. That is surface 2 in its obvious form,
and §5 says do not build it.

There is also nothing else. `@jini-ai/admin/react` exports six components and two hooks
(`react/index.ts`, `react/components/`, `react/hooks/`) — `ConfirmButton`, `ConfirmDialog`,
`DataTable`, `InteractiveHtmlEditor`, `RowMenu`, `Sidebar`. **No slots, no panel registry, no
contribution points, no `children`-based extension seam.** Its header states the design rule
(`:6-9`): anything that decides *policy* lives in `/core` and *is passed in as data*. That rule is
the answer to this whole section, and §3.2 is what it looks like when followed.

### 3.2 `AdminEntityPort` — the real extension point, and it carries no customer code

`AdminEntityPort` (`Jini core/ports/entities.ts`) is the one port generic over what it fronts, and its
header (`:10-18`) states exactly the problem Zana now has:

> An application's own entities are not like that. A recipe app has recipes and authors; a warehouse
> app has pallets and SKUs. […] So this port carries its own schema. An adapter declares an
> `AdminEntityDescriptor`, and the row type is *derived* from it […] which is what makes one screen
> able to render any entity with no per-entity code.

Zana has this wired and has already run the experiment. `entity-registry.ts:5-9`:

> Registering an entity is one line below. Nothing else changes: no `panels.tsx` entry, no `nav.ts`
> entry, no screen, no route.

And the spike that tested the claim, `dummy-recipes-app/entity-ports.ts:8-10`:

> This is the whole of what a vibecoded app writes to get an admin: two descriptors and two adapters.
> There is no `Recipes.tsx`, no `Authors.tsx`, and nothing in `features/entities/` names either
> entity — that is the claim this file exists to test.

**Why this is the safe shape, structurally and not by discipline.** A descriptor is data. The field
vocabulary is a *closed* union of seven kinds (`ports/entities.ts:62-69`), closed on purpose
(`:52-54`):

> A host cannot add a seventh kind by widening a string — it would render as nothing. Adding a kind
> is a change to this package.

That is the property that makes an **untrusted** descriptor tolerable: the worst outcome of a hostile
descriptor is a screen that renders nothing. I checked the render path for raw-HTML sinks —
`features/entities/` contains no `dangerouslySetInnerHTML`. (One sink does exist elsewhere and it
constrains the design; §5.3.)

### 3.3 New finding — how far the runtime-registry change actually reaches

Report 21 §11 flagged this as its top uncertainty. It is now settled, and the answer is better than
feared but not free.

`ADMIN_ENTITY_REGISTRY` is touched in **exactly one file** —
`features/entities/hooks/entities-dependencies.hooks.ts:18-19` — behind `EntitiesRegistryPort`, and
that port's header (`entities-port.hooks.ts:8-21`) is emphatic that the feature speaks
`AdminErasedEntityPort` from the package and declares no local lookalike. So swapping a build-time
registry for a per-site one is a change to one binding file, not to any screen.

**The catch, which needs naming before anyone estimates it:** the port is **synchronous**.

```ts
// apps/admin/src/features/entities/hooks/entities-port.hooks.ts:23-30
export interface EntitiesRegistryPort {
  listEntities(): readonly AdminErasedEntityPort[];
  getEntity(name: string): AdminErasedEntityPort | null;
}
```

A fetched descriptor set is a promise. Two ways out:

1. **Make the port async.** Touches every entity hook and screen, and invites exactly the local-type
   drift the port header exists to prevent.
2. **Resolve before mount.** A gate above the `entities` panel fetches and validates the site's
   descriptors, then renders the subtree with a synchronous port over the resolved registry. One new
   file; port, hooks and screens untouched.

**Recommend (2).** It also gets the per-site failure isolation report 21 §3 asked for for free — a
descriptor set that fails validation degrades that one site's Data screen instead of throwing at
module load and taking the admin down.

### 3.4 What Tovu's plugin system actually contributes — the prior art agrees

The brief asked what a Tovu plugin can contribute. From source, not the README:

| Contributes | Evidence |
|---|---|
| **One** content hook point — `content.entry.beforeSave` | `plugin-runtime/manifest.ts:141` — `const VALID_HOOKS = new Set(["content.entry.beforeSave"]);` |
| Namespaced custom fields, `ext.{pluginId}.{field}` | `manifest.ts:44-46`; `queryable` must be `false` in v1 |
| Agent tools, folded into `search_tools` | `capability-tool-registrations.ts:53-58` |
| **HTTP routes** | **No.** No route registration in `loader.ts`, `activation.ts`, or `capability-sdk.ts` |
| **Admin UI** | **No — and it was deliberately deferred** |

That last row is the one worth reading twice. The field exists on the manifest and is dead:

```ts
// Tovu apps/website/src/features/plugin-runtime/manifest.ts:75-76
/** Parsed-and-stored, UNUSED in v1 (forward-compat, no behavior — state.spec.md §2). */
readonly adminSurfaces?: readonly unknown[] | null;
```

**The most mature extension system in this stack shipped data plus one hook, and explicitly declined
admin UI while reserving the field name.** That is not an accident to route around. It is the same
conclusion §5 reaches, reached once already by the same people on a system with a lower risk profile
— Tovu's plugins are Leona's own; Zana's would be strangers'.

---

## 4. Surface 3 — the site API

### 4.1 "A front-end app must not talk to the admin at all" — correct, and the reason is stronger than the brief's

The brief argued: the admin is a UI, not a backend, and an app calling it would break whenever the
admin is not running. Both true. But in Zana the argument does not need the hypothetical, because the
admin **has no backend to be called**. An app that called Zana's admin today would be calling
`mock-backend.ts` (§0.1) — an in-memory fixture router in someone's browser tab. There is nothing
behind it to reach.

Tovu's shape confirms the target: the site serves from `content.db`, the admin edits `content.db`,
neither calls the other (`sites/README.md:11-28` — one folder holds the data, and both processes bind
to it). The server owns the API; the admin and the customer app are two independent clients.

**Accepted without qualification.**

### 4.2 Why "the same API with CORS relaxed" is not merely wrong, it is operator RCE

Zana's operator surface is one bearer token over everything. `provisionApiToken` (`main.ts:58`) mints
one process-wide secret; `installStrictApiAuth` (`main.ts:174`) wraps the HTTP server's single
`'request'` listener in front of the whole Express app; six probe paths are exempt
(`security.ts:78-81`) and nothing else is. Behind that gate sits, among other things:

> `POST /api/sandbox/exec` **runs commands as the server's OS user**.
> — `sandbox-routes.ts:18`

Adding a customer origin to the allow-list hands that origin's pages full browser access to that
whole surface. `security.ts:110-113` states the property directly:

> Load-bearing consequence, from the review's F6: anything served *from* an allow-listed origin
> inherits full browser access to this daemon.

So there is no version of "same API, wider CORS" that is not arbitrary code execution as the operator,
for every customer app Zana hosts. **The site API must be a different prefix with different auth, not
the operator API with a different origin policy.**

Two further facts constrain the design and are easy to get wrong:

- **The origin allow-list is global and set once.** `applyOriginAllowList` runs before
  `createLocalNodeDaemon` because *"the origin guard reads its list once at composition time, so a
  later write is never seen"* (`main.ts:48-51`). It is not a per-route mechanism and cannot be made
  into one. A per-site CORS policy is therefore the site API's **own middleware on its own prefix** —
  never an addition to `JINI_ALLOWED_ORIGINS`.
- **The origin guard is not authentication and never was.** `security.ts:18-22`: a request that omits
  `Origin` passes unconditionally, and omitting `Origin` is the default for every non-browser client
  *"including server-side code inside a generated app, which is Zana's normal caller rather than an
  exotic one."* Origin policy stops hostile browser pages. Auth is the token's job.

### 4.3 The shape I recommend

**Prefix.** `/api/sites/:siteId/data/*`, a sibling of the operator routes report 21 §7.3 already
specifies (`/api/sites/:siteId/sandbox/*`), mounted through the same `httpExtensions` seam. Same
transport, different gate.

**Scope — one site, enforced twice.** A site token carries exactly one `siteId` and grants that
site's data and nothing else: no sandbox, no exec, no site list, no create, no activate. Every route
validates the URL segment against `SITE_NAME_PATTERN` at the boundary *before any path is built*
(report 21 §7.4 already requires this for the sandbox routes, `21:528-529`), and then checks it equals
the token's site. Two layers, matching Tovu's own `site-registry.ts:108-114`.

**Auth — the app's server holds the token; the browser never does.** This is the direct answer to the
owner's question about a front-end app. The normal shape:

```
sauna.com browser  ──►  sauna.com's own server  ──►  Zana  /api/sites/sauna-com/data/*
                        (holds the site token)         (validates token ↔ :siteId)
```

The customer's app already has a server — it is a Vite/React app today
(`sandbox-routes.ts:42` mounts `LOCAL_VITE_REACT_TEMPLATE`), and `security.ts:19-21` names
server-side code inside a generated app as Zana's *normal* caller. Server-to-server means no CORS
question at all, no `Origin` header, and no token in anyone's devtools. **A browser-held site token is
a published secret.**

**If a browser must call Zana directly** — a static site with no server, which is a real case — that
is a *second*, narrower mechanism and I would defer it: a per-site, read-only, publishable key plus a
per-site CORS allow-list keyed to that site's registered origins, on read routes only. Writes stay
server-side. Do not build this until a site needs it; building it early means designing a public-key
lifecycle for a caller that does not exist yet.

**How it differs from the operator API, in one table:**

| | Operator API | Site API |
|---|---|---|
| Prefix | `/api/*` | `/api/sites/:siteId/data/*` |
| Auth | one process-wide bearer (`main.ts:58,174`) | per-site token, `siteId` in the token |
| Scope | everything, incl. `exec` as the OS user | one site's data rows |
| Caller | operator's browser, via Studio/admin | the customer app's **server** |
| CORS | `JINI_ALLOWED_ORIGINS`, two exact origins, global | own middleware on own prefix, per site |
| Blast radius of a leak | the machine | one site's data |

**And the admin reads the same API.** That is what makes one shell sufficient: the admin fetches a
site's descriptors and rows through the site surface (with operator credentials), the app fetches its
own rows through the same surface (with its site token). Neither is a client of the other.

---

## 5. Security verdict on admin UI extensions

### 5.1 The admin origin is about to become an operator-authority origin

Today the admin talks to nothing (§0.1), which is the only reason this is not already a live problem.
Wiring it — which §6 recommends — means adding `http://localhost:5373` and `http://127.0.0.1:5373` to
`JINI_ALLOWED_ORIGINS`, exactly as `security.ts:105-107` instructs. From that moment the admin origin
inherits *"full browser access to this daemon"* (`security.ts:110-113`) and holds the operator's
session.

**Third-party code inside that origin is operator RCE by a shorter path than `exec` itself.** Not
"could leak data" — the extension shares an origin with a client authenticated to a surface that runs
shell commands as the server's OS user.

### 5.2 The `ext` precedent shows this hazard is real in this codebase, one line away

`chatTransport.ts:244` forwards every unrecognized payload into a registry keyed by
`payload.type`:

```ts
return { kind: 'ext', name: typeof payload.type === 'string' ? payload.type : 'agent', data: payload };
```

and `:235-243` records precisely why nothing has burned yet:

> Studio registers NO renderer today, and an unregistered name renders nothing at all […] But two of
> the renderers a host CAN register there, `McpUiSurfaceCard` and `A2uiSurfaceCard`, host content in
> an iframe. Registering either one in Studio would put model-controlled markup inside Studio's own
> origin — which is precisely the origin `apps/server/src/main.ts` allow-lists for full,
> unauthenticated access to the daemon. If a surface renderer is ever wanted here, it belongs on a
> separate origin, not this one.

Two things to carry from it. First, safety here rests on *nobody having registered a renderer* — a
one-line commit away, and a plausible-looking one. Second, that payload is **model**-controlled. A
customer extension is **attacker**-controlled by definition. The hazard class is already documented in
this stack; surface 2 in its obvious form would instantiate it deliberately.

### 5.3 One concrete sink that constrains the descriptor design too

`AdminNavEntry.icon` is *"Inner SVG markup"* (`Jini core/manifest/types.ts:82-85`), and the renderer
injects it raw:

```tsx
// Jini packages/admin/src/react/components/Sidebar.tsx:125-135
function Icon(props: { markup: string }) {
  return <svg viewBox="0 0 18 18" … dangerouslySetInnerHTML={{ __html: props.markup }} />;
}
```

`features/entities/` has no such sink, so today's descriptor path is clean. But this is a standing
constraint on anything site-supplied: **a site-supplied descriptor must never carry an icon, a label
rendered as markup, or any other string that reaches this function.** Icons for site entities come
from a Zana-owned set, chosen by key.

I am marking this **evidenced as a raw-HTML sink, not confirmed exploitable**: `innerHTML`-inserted
`<script>` does not execute, but SVG carries event-handler attribute surface (`onload`, `onbegin`) that
generally does. Worth a Security Agent pass before anyone relies on "it's only an SVG."

### 5.4 Verdict

**Do not build admin UI extension points in their obvious form — a customer shipping JS that runs in
Zana's admin. Not now, and not after iframe isolation either.**

The "wait for isolation" answer sounds responsible and is not, because it misdiagnoses the problem.
Isolation contains the *code*; the thing an admin extension exists to do is reach the operator's data,
so the iframe needs a channel back, and the channel carries the authority the sandbox just removed.
Isolation relocates the question to the channel's scope. If the channel is going to be scoped anyway,
scope it and skip the third-party code — which is §5.5.

**Two things that would change this verdict**, so it is falsifiable rather than a permanent no: a
genuine customer requirement that the descriptor vocabulary provably cannot express (§7, Q3), or an
admin served from a per-site origin that is *not* in `JINI_ALLOWED_ORIGINS`, with a scoped
`postMessage` channel — a real subsystem, worth building only against a real requirement.

### 5.5 The honest intermediate is not a compromise. It is better.

**The customer supplies data; Zana supplies all the code.** A site declares an
`AdminEntityDescriptor` set plus a per-site data API, and gets full CRUD screens with pickers,
relations and validation — with no customer JavaScript anywhere near the admin origin.

This is not a downgrade from "real" extensions. It is stronger on the axis that matters — the field
vocabulary is closed (`ports/entities.ts:52-54`), so the worst a hostile descriptor achieves is a
screen that renders nothing — and it is the mechanism this repo already prototyped and Tovu already
converged on (§3.4). Its ceiling is real and should be stated: **a site cannot express a screen that
is not a list/detail over rows.** sauna.com's bookings table, yes. A booking *calendar*, no. When a
customer needs the calendar, the answer is a Zana-built panel behind `requires`
(`manifest/types.ts:139-147`) — product code, shipped by Zana, gated on the capability being wired —
not customer code in the admin.

---

## 6. The smallest next step

The brief asked for the smallest step that makes the admin actually control a site, given three
endpoints are already being called by shipped admin code. Given §0.1, "serve the three endpoints" is
not that step — nothing would call them.

**The smallest step is one vertical slice, `GET /api/sites`, wired end to end, replacing exactly one
mock route.**

1. **Server.** A `createSiteRoutes` registrar alongside `createSandboxRoutes`, mounted in the same
   `httpExtensions` array (`main.ts:158`). One route: `GET /api/sites`, listing what is on disk.
   Behind the existing bearer gate; nothing added to `OPEN_PROBE_PATHS`.
2. **Admin transport.** A `proxy` block in `apps/admin/vite.config.ts` (currently absent), and the two
   admin origins added to `STUDIO_DEV_ORIGINS` (`security.ts:114-117`) — the same change
   `security.ts:105-107` says to make *"in the same change that adds admin's `/api` proxy, not
   before."*
3. **One binding, not the whole file.** Point `defaultSitesPort.listSites`
   (`features/sites/hooks/sites-dependencies.hooks.ts:8`) at a real `fetch` of the new route. Leave
   `createSite`/`activateSite` on the mock. `SitesPort` (`sites-port.hooks.ts:15-19`) does not change;
   `Sites.tsx` does not change; the fake (`:27-36`) keeps the tests green.

**Why this slice and not another.** It is the first time a byte crosses from Zana's server into
Zana's admin, and it proves the three things every later step depends on — the proxy, the origin
entry, the auth header — with one read-only route where a mistake cannot corrupt anything. It also
forces the token question into the open immediately: the admin's browser needs the bearer token to
get past `installStrictApiAuth` (`main.ts:174`), and how it gets one is a real design decision that
should be made on a `GET` of a directory listing rather than discovered later on a write.

**What it deliberately is not.** Not `activateSite` — report 21 §4 shows activation is a restart
ceremony whose semantics are changing under one-process-per-site anyway, so wiring it now wires
something already scheduled for replacement.

**Then, in order:** the sandbox routes gain their `:siteId` segment (report 21 §7.3, including the
per-site single-flight fix that is a silent wrong-answer bug at `sandbox-routes.ts:295-310`); then the
site data API (§4.3); then the request-time entity registry (§3.3). Admin UI extensions do not appear
on this list, by §5.4.

---

## 7. Decisions for Leona

**Q1. Is descriptor-driven the settled answer for a customer's admin screens, or a stopgap?**
This report treats it as the answer, not a placeholder (§5.5). It is a real ceiling: list/detail over
rows, no calendars, no dashboards, no bespoke widgets. *Recommendation: settle it as the answer.* The
escape hatch for a customer who needs more is a Zana-built panel gated on `requires`, not customer
code. Saying so now stops "extensions" from being re-proposed every quarter.

**Q2. Does the customer app's server hold the site token, or does the browser?**
§4.3 recommends the app's server, because a browser-held token is published. This is a constraint on
what Zana can host: a purely static customer site cannot write. *Recommendation: server-side tokens
now; a read-only publishable key later, only when a real site needs it.*

**Q3. What is the first customer screen that descriptors provably cannot express?**
The cheapest test of §5.5's ceiling, and the one thing that could change §5.4's verdict. Worth
answering with a real customer requirement rather than in the abstract.

**Q4. How does the admin's browser get the bearer token?**
Forced by §6 step 2 and unanswered today. Studio's answer is a Vite proxy that injects it
server-side; whether admin does the same, or the operator pastes it, or `provisionApiToken` grows a
session exchange, is a real decision. *Recommendation: mirror Studio's proxy injection for now* —
smallest change, same trust model, and it does not put a full-authority token in `localStorage`.

---

## 8. Where I am uncertain, and the cheapest experiment for each

1. **Whether `features/entities/` renders a *runtime-fetched* descriptor faithfully.** I established
   the wiring reaches one file and the port is synchronous (§3.3), and I read the index screen — I did
   not read `EntityList.tsx` / `EntityDetail.tsx` internals. *Cheapest test:* in
   `entities-dependencies.hooks.ts`, build the registry from a descriptor object round-tripped through
   `JSON.parse(JSON.stringify(...))` and confirm the Data screens still render. If they do, a fetched
   descriptor is the same object.
2. **Whether the `Sidebar` icon sink is exploitable** (§5.3). *Cheapest test:* a Security Agent pass,
   or an `AdminNavEntry.icon` of `<circle r="1" onload="…"/>` in a scratch build.
3. **Whether a per-site CORS middleware composes cleanly with http-kit's global origin guard.** I read
   the guard's rationale in `security.ts`, not `origin-validation.ts` itself. *Cheapest test:* mount a
   trivial route under `/api/sites/x/data/ping` with its own CORS headers and curl it with a
   non-allow-listed `Origin`. If the global guard 403s it first, the site API needs its own prefix
   *outside* `/api`, which is a design change worth knowing about before it is built.

---

## 9. Handoff contract

**Inputs used:** Jini `packages/admin/src/core/{ports/plugins.ts, ports/entities.ts, manifest/types.ts,
manifest/rules.ts, index.ts}`, `react/{index.ts, components/Sidebar.tsx}`; Zana
`apps/server/src/{main.ts, sandbox-routes.ts, security.ts}`, `apps/admin/{vite.config.ts,
src/lib/api.ts, src/lib/mock-backend.ts, src/lib/site-url.ts, src/panels.tsx, src/nav.ts,
src/entity-registry.ts, src/features/sites/hooks/*, src/features/entities/{EntityIndex.tsx, hooks/*},
src/dummy-recipes-app/entity-ports.ts}`, `apps/studio/src/data/chatTransport.ts`; Tovu
`sites/README.md`, `apps/website/src/features/plugin-runtime/{manifest.ts, hook-registry.ts}`; report
`21-multi-site-architecture.md`.

**Output summary:** Three surfaces separated. Surface 1 (server routes) exists. Surface 2 (admin UI)
splits — panels are compile-time and must not take customer code; the entity registry is the real,
data-shaped extension point and is already prototyped. Surface 3 (site API) must be built as a
separate prefix with per-site tokens, held by the customer's server, never as the operator API with
relaxed CORS.

**Risks:** (a) Adding the admin origin to the allow-list makes it an operator-authority origin — §5.1,
and it is a prerequisite of §6 step 2, so it lands early. (b) The `ext` renderer registry is one
registration from model-controlled markup in an allow-listed origin — §5.2. (c) `AdminNavEntry.icon`
is a raw-HTML sink — §5.3. (d) The entity port's synchronicity is a real, contained cost — §3.3.

**Suggested next assignee:** Programmer, for §6's one vertical slice. Security Agent for §8.2 before
any site-supplied descriptor reaches a nav entry.
