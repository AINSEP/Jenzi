# N Sites on One Zana — Directory Model, Admin Topology, and the Route Contract

- Agent: Software Architect (Execution)
- Date: 2026-09-05
- Question, in the owner's words: *"we have sauna.com and then cars.org. These will be two sites,
  and they're custom sites, but we can both run them on Zana Studio. We just have the `sites/` set
  up like we do in Tovu. Does this make sense?"* and *"how each of these will connect to an admin —
  it's going to have to be its own admin, right? Or no."*
- Status: design only. **No implementation code was written.** `/Users/la/Programming/Tovu` was read
  strictly read-only; nothing there was modified, built, or run.

**Short answer to the owner's first question: yes, `sites/` is the right model, and Zana needs it
more urgently than Tovu did — because Zana's generated app currently lives *inside the product
package* (`apps/server/.zana-data/sandboxes/app/`), which is the exact mistake Tovu's `sites/` move
was created to undo.**

---

## Sampling notice

**Read in full:** Tovu `sites/README.md`; Tovu `apps/website/src/platform/site-dir/site-root.ts`,
`site-registry.ts`, `active-site.ts`, `index.ts`; Tovu
`apps/website/src/server/inbound/admin-http/routes/system/sites.ts` (1–120);
Tovu `apps/website/src/server/runtime/composition/site-switcher-enabled.ts`; Tovu `.gitignore`
(sites block); Zana `apps/server/src/main.ts`, `sandbox-routes.ts`, `sandbox/local-provider.ts`,
`sandbox/project-root.ts`; Zana `.gitignore`; Zana `apps/admin/INFO.md`, `vite.config.ts`,
`src/entity-registry.ts`, `src/lib/site-url.ts`, `src/features/sites/rules.ts` (1–80);
Jini `packages/sandbox/src/core/ports.ts:215-245`.

**Read in part:** Zana `apps/admin/src/lib/api.ts` (1–80, 1690–1760, sites block), `src/panels.tsx`
(125–165); Zana `apps/server/src/sandbox/local-session.ts` (export/structure grep); Zana
`apps/studio/src/data/sandboxClient.ts` (route-path grep); report `20-tovu-runner-app-registry-prior-art.md`
(§1, §6.4–6.7); `.local-artifacts/zana-gap-analysis-2026-09-04/12-server-reuse-plan.md`
(§7.2, Stages 4–6); the historical Jenzi backlog (current in JPL).

**Not read:** Tovu's `init-site.ts` / `read-site-dir.ts` / `boot-site-dir.ts` internals (their
contract is quoted by their callers, which was enough); Tovu's admin `Sites.tsx` rendering; Zana's
`apps/admin/src/features/entities/` render path; Zana's `apps/desktop/`. Each is named below where
its absence bounds a claim.

**Confidence:** directory model **High** (grounded in Tovu source + Tovu's own recorded scar).
One-admin recommendation **High** (Tovu shipped the experiment; Zana already carries the port).
Route-contract changes **High** (read every affected line). Process-topology recommendation
**Medium-High** — it turns on one open question about per-site databases, called out in §9.

---

## 0. Four corrections before anything else

The brief said "never trust a README or a comment over source." That rule paid out four times, and
three of the four are in the document the owner pointed at as the model.

1. **Tovu's `sites/README.md:7-9` — "Only this README is tracked. Every `sites/<name>/` folder is
   gitignored" — is FALSE as of 2026-08-31.** Tovu's own `.gitignore:42-44` reverses it: *"sites/ is
   now TRACKED. Ignoring it wholesale meant every git-based deploy (Fly, Railway, Render, App
   Runner) booted a container with no content.db, no themes and no theme.json — a correct image with
   no site in it."* Only six patterns stay ignored (`.gitignore:57-62`): `content.db` + sidecars,
   `content.db.bak-*`, `restore-point-*.db`, `out/`, plus `content.seed.db`'s sidecars (`:67-68`)
   and the ops journals (`:74-76`). This matters directly — the owner's instinct to copy the model
   would have copied a policy Tovu already abandoned. §5 says what Zana should do instead, and why
   the answer differs.
2. **`sites/README.md:46` — "Resolution lives in `src/site-dir/site-root.ts`" — is a dead path.**
   The real file is `apps/website/src/platform/site-dir/site-root.ts`. The README predates a
   monorepo split.
3. **`sites/README.md:33-42` — "`src/themes/` is read-only stock"** — also stale. Tovu's
   `.gitignore:37` records the current location parenthetically: *"the product's own theme tree
   (then `src/themes/`, now `content/themes/`)"*.
4. **Zana's `apps/admin/INFO.md` opens "The Tovu admin SPA … served at `/admin` … by
   `src/server/middleware/admin-static.ts`."** No such file exists in Zana; the whole of
   `apps/server/src` is eleven files (`main.ts`, `sandbox-routes.ts`, `security.ts`, and
   `sandbox/*`). The file is a verbatim port of Tovu's doc and describes Tovu's server, not Zana's.

None of this weakens the `sites/` idea. It does mean the README is a design artifact to reason
from, not a spec to copy.

---

## 1. The crucial distinction: is a site's data and its source one concept or two?

**One concept. One directory. And Tovu already proved it, in the one part of a Tovu site that is
not data.**

In Tovu, sites differ only in data — with a single exception, and the exception is the whole
argument. `themes/` is **source**: templates, CSS, and JS that a site edits. It used to live inside
the product tree, and `site-root.ts:8-12` records what that cost:

> `infra/` conflated two things with opposite lifecycles: the repo's own scratch space, and the
> SITE's data. Upgrading Tovu should replace the first and never touch the second — and keeping them
> in one directory is how a site's themes ended up living inside the package at `src/themes/`, where
> an upgrade destroys them along with their own "reset to original" backups (`__original-themes__/`).

So Tovu already had to file editable, site-owned *code* somewhere, and the answer it reached was:
inside the site folder, beside the data. A vibecoded Zana app is the same category as a Tovu theme,
only more so — a theme starts as a copy of stock and diverges; a Zana app never had a stock ancestor
to diverge from after the first scaffold.

**The organising property is not "data vs. code." It is "does an upgrade own this?"** Everything an
upgrade replaces is product. Everything an upgrade must not touch is site. `sauna-com/`'s React
source is squarely the second, so it goes in the site folder, and there is no second top-level
concept to invent.

**Zana is already making the mistake Tovu made, one level less visible.** The generated app lives at
`apps/server/.zana-data/sandboxes/app/` — `dataDir` defaults to `path.join(process.cwd(),
'.zana-data')` (`apps/server/src/main.ts:31`), and `main.ts:37-38` states that under `npm run dev`
the cwd is `apps/server`. Confirmed on disk. That directory is **inside the product package**: a
`git clean`, a package-level wipe, or an `rm -rf apps/server` during a restructure destroys the
user's app, and it is invisible to anyone reading the repo because `.gitignore:20-21` hides it. This
is `src/themes/` again, and it is the single strongest argument for making the move now rather than
at Stage 5b.

---

## 2. The layout

Written the way Tovu's README writes it, at the **repo root** — deliberately not under
`apps/server/`, and deliberately not `<cwd>`-relative (see §7).

```
sites/                       one folder per site. NOT product.
  README.md                  the only tracked file (see §5)
  sauna-com/
    site.json                id, displayName, templateId, createdAt — the commit marker
    app/                     THIS SITE'S SOURCE. The vibecoded app. Irreplaceable.
      src/  package.json  vite.config.js  …
      node_modules/          REGENERABLE — npm's, must live here (see below)
      dist/                  REGENERABLE — build output
    data/                    the app's own runtime data (Stage 4+)
      content.db             (+ -wal / -shm sidecars)
      uploads/
    logs/                    <processGeneration>.log, one file per launch
  cars-org/
    …identical shape
```

**Product, replaced by every upgrade, never inside a site folder:** `apps/server/`, `apps/studio/`,
`apps/admin/`, `apps/desktop/`, `packages/` if one appears.

**One divergence from Tovu's layout, stated rather than hidden.** Tovu groups everything
regenerable under a single `out/` (`sites/README.md:30-31`: *"it is the only part of a site that can
be thrown away and rebuilt"*). Zana cannot: `node_modules/` and `dist/` must sit where npm and Vite
put them, which is inside the project root the sandbox spawns in
(`local-session.ts:198-201` spawns with `cwd: projectRoot`). So the operator rule has to be stated
per-path instead of by grouping:

> Inside a site folder, exactly two paths are regenerable: `app/node_modules/` and `app/dist/`.
> Everything else — `app/`'s own source included — is irreplaceable.

**Backup unit** is unchanged from Tovu (`sites/README.md:62-66`): stop the process, then the whole
`sites/<name>/` folder is the backup, self-contained.

### Naming

`site.json`'s `id` doubles as the folder name and as a URL path segment, so it takes Tovu's
`SITE_NAME_PATTERN` verbatim — `/^[a-z0-9-]+$/`, max 100 chars
(`site-registry.ts:36-46`). Tovu's reasoning transfers exactly and is worth quoting because it is a
security argument, not a style one (`site-registry.ts:38-43`): *"THIS value doubles as a path
segment … so it must stay filesystem- and URL-safe, and specifically must reject `.`, `/`, and empty
segments so a caller-supplied name can never resolve outside `sitesRoot` (no `..` is even
expressible in this character class)."* In Zana the id reaches the server from a URL, so this
matters more here than there — see §8.

---

## 3. One admin shell, or one admin per site?

**One admin shell. Definite recommendation.**

**The one-sentence reason: the admin is product code that an upgrade replaces, and Zana's admin
holds no per-site state whatsoever — so a per-site admin would mean N copies of replaceable product
code living inside folders an upgrade must never touch, which is `src/themes/` a third time.**

The longer case, in the order the brief asked for it.

**The admin is product code.** `apps/admin/` is a Vite/React SPA (`apps/admin/vite.config.ts:13-46`)
with its own `package.json`, built and shipped with Zana. It sits under `apps/`, which is precisely
the set `sites/README.md:3-5` says an upgrade replaces.

**It holds no per-site state — established from source, not from `INFO.md`.** Every screen reads
through one function, and that function talks to nothing durable:

```ts
// apps/admin/src/lib/api.ts:1710-1712
async function request<T>(path: string, init?: RequestInit, onOk?: (res: Response) => void): Promise<T> {
  return mockRequest<T>(path, init, onOk);
}
```

`request` delegates to an in-memory fixture router (`src/lib/mock-backend.ts`), and the port note at
`api.ts:1693-1707` says why in as many words: *"Zana has no Tovu backend anywhere near it."* The
workspace is a single hardcoded constant, `WORKSPACE_ID = "workspace-local"` (`api.ts:4`). The only
place the admin persists anything is the browser. **There is therefore nothing in `apps/admin/` that
would need to be copied per site — because there is nothing there at all.**

**Tovu already ran this experiment, and shipped one shell.** Its "Sites" screen
(`apps/website/src/server/inbound/admin-http/routes/system/sites.ts`) is one screen in one admin
that lists every site under `sites/` (`site-registry.ts:76-104`) and reports which one the process
is bound to (`:177-181`). **Zana already carries the port of it**: `apps/admin/src/features/sites/`
exists — `Sites.tsx`, `rules.ts`, `sites-i18n.ts`, hooks — wired into the nav at
`apps/admin/src/panels.tsx:135-155`, whose comment states the framing better than I would:

> it answers the question that comes BEFORE every other screen in this admin: which site is all of
> this about? Every grouped section below (Pages, Posts, Media, Themes, …) is scoped to whichever
> site this one names, so filing it among them would put the frame inside the picture.

That is the one-admin-shell architecture, already drawn. It calls
`/workspaces/${WORKSPACE_ID}/system/sites` (`api.ts:2988`), `POST` of the same for create
(`:2993`), and `.../:name/activate` (`:3002`) — three endpoints Zana's server does not serve, which
§10 turns into work rather than leaving as a lie.

**What happens on upgrade.** One shell: `apps/admin/` is replaced, `sites/` is untouched, every
site's screens come back because they were never in the site folder. N shells: each site folder
holds a build of an admin, an upgrade either misses them (N stale admins against a new API) or
reaches into `sites/` to update them (the forbidden write). The second is not a hypothetical failure
mode; it is the `__original-themes__` destruction at `site-root.ts:8-12` with a different noun.

**Do not conflate this with the generated app's OWN admin.** Two different audiences:

| | Zana's operator admin | A site's own admin |
|---|---|---|
| Audience | whoever runs Zana | sauna.com's owner |
| Shows | which sites exist, lifecycle, ports, logs, create/delete | sauna.com's bookings, its customers |
| Lives in | `apps/admin/` (product) | rendered by `apps/admin/` from descriptors the SITE supplies |

The second already has a working prototype in this repo, and it is the mechanism that makes one
shell sufficient. `apps/admin/src/dummy-recipes-app/entity-ports.ts:6-11` states the claim:

> This is the whole of what a vibecoded app writes to get an admin: two descriptors and two
> adapters. There is no `Recipes.tsx`, no `Authors.tsx`, and nothing in `features/entities/` names
> either entity — that is the claim this file exists to test.

So a site gets bespoke admin screens without a line of product code per site.

**One concrete gap the decision creates, and it must not be discovered later.** The entity registry
is **build-time**: `ADMIN_ENTITY_REGISTRY` is a module-level constant built from literal imports,
and `entity-registry.ts:11-16` says `createAdminEntityRegistry` *"validates every descriptor here at
module load."* With N sites, descriptors cannot be in the bundle — they belong to the site and
change when the site changes. **The registry has to become request-time: fetched per site, validated
per site, with a validation failure degrading that one site's screens rather than throwing at module
load and taking the whole admin down.** That is a real piece of work, it is a direct consequence of
choosing one shell, and it is cheaper than N shells by a wide margin.

**How the shell addresses a site it is not serving.** In Tovu it cannot, and that is the divergence
point — see §7. In Zana the shell addresses every site the same way: by id, in the URL. Nothing is
"currently serving" at the control-plane level, because the control plane never binds to a site.

---

## 4. Where Zana genuinely diverges from Tovu: runtime site selection

**Tovu resolves one site per process, once, at boot.** `resolveSiteRoot`
(`site-root.ts:63-71`) reads `TOVU_SITE_DIR` → `TOVU_SITE` → `<cwd>/sites/tovu-com`, and
`active-site.ts:10-15` is unambiguous about the consequence:

> `siteDir()` … resolves `TOVU_SITE_DIR`/`TOVU_SITE` once, at process boot, and
> `content.db`/uploads/themes all bind off that single resolution — a running server cannot swap its
> own database out from under itself. The owner was told this and chose the design anyway:
> **activate = persist the choice, then a human restarts.**

That is why Tovu's Sites screen has a three-state badge — `serving` / `pending-restart` / `idle`
(`apps/admin/src/features/sites/rules.ts:36-51`, ported into Zana already) — and why `rules.ts:9-13`
says the screen "is capable of telling a lie."

**Zana must not copy this.** Stage 5b's own acceptance criterion is *"two generated apps preview
simultaneously at distinct URLs"* (`12-server-reuse-plan.md`, Stage 5b). A boot-time binding makes
that impossible by construction. So:

### Recommendation

| Concern | Tovu | Zana |
|---|---|---|
| Where sites live | `<cwd>/sites` | `ZANA_SITES_DIR`, default `<repoRoot>/sites` — **one** env var, the container-volume knob |
| Which site is served | `TOVU_SITE_DIR` > `TOVU_SITE` > default, at boot | **not an env question at all** — every request names its site by id |
| Per-subpath overrides | `TOVU_THEMES_DIR`, `TOVU_MEDIA_UPLOADS_DIR`, … each independent | **drop the family entirely** |
| Switching sites | persist + human restart | nothing to switch; both are live |

**Why drop the `TOVU_*_DIR` family.** Its stated purpose is *"a deployment that relocates exactly
one directory (a large uploads volume, say) does not have to move the rest"* (`site-root.ts:52-54`).
That reasoning holds only at one-site-per-process: with N sites, one process-global
`ZANA_UPLOADS_DIR` would point every site at the same directory, which is a data-mixing bug wearing
a config knob. If a deployment must relocate one site's uploads, that belongs in **that site's
`site.json`**, per site. Keep exactly one env var; put per-site paths in per-site files.

**Do keep a single-site pin, but as a deployment mode rather than a selector.** `ZANA_SITE=<id>`
should mean "this daemon serves only this site" — for a single-tenant Stage 6 deploy. The registry
then holds one row and **the routes are unchanged**, because they were always id-addressed. One
route contract for both topologies is worth more than the handful of characters a special case would
save. Tovu reached the same shape from the other direction with `isSiteSwitcherEnabled`
(`site-switcher-enabled.ts:8-12`), whose table already says a hosted multi-tenant deployment wants
this OFF because *"workspaces already exist and are the correct axis there."*

**Do not use `process.cwd()` for the sites root.** It is how the current mistake happened
(`main.ts:31`, cwd = `apps/server` under `npm run dev`). Resolve `ZANA_SITES_DIR` against the repo
root, or require it absolute.

---

## 5. Tracked or gitignored — and why Zana's answer differs from Tovu's current one

**Recommendation: `sites/*` gitignored in the Zana repo, `sites/README.md` tracked. Each
`sites/<id>/app/` is its own git repository.**

This is Tovu's *pre-2026-08-31* stance, and adopting it now — after Tovu abandoned it — needs the
reason stated, because otherwise it looks like copying stale advice.

**Why Tovu reversed.** `.gitignore:42-44`: a git-based deploy (Fly, Railway, Render, App Runner)
builds an image from the repo, so if the site is not in the repo, the container boots with *"a
correct image with no site in it."* Tracking the site is what makes a deploy carry its content.

**Why that reason does not transfer.** A Tovu site is *Tovu's own* content — `tovu-com` is the
product's website. A Zana site is **someone else's application**. Tracking `sites/sauna-com/app/` in
Zana's repository would put a customer's source into the product's git history permanently, and
Zana's own `.gitignore:15-18` already articulates the mechanism for the adjacent case:

> Each of these is already its own git repo. Tracking them here would commit a gitlink pointing at a
> remote we do not configure, which clones as an empty dir.

**How Zana gets Tovu's deploy benefit without the cost.** Per-app git. `sites/<id>/app/` is
initialised as its own repository at scaffold time; Stage 6's deploy pushes *that* repo, not Zana's.
This is strictly better than Tovu's tracked-sites arrangement for Zana's purposes: each app gets its
own history, its own remote, and its own deploy trigger, and a customer can be handed their
repository without a filter-branch.

**Track `sites/README.md`** for the same reason Tovu does (`sites/README.md:7-9`): the directory has
to survive a fresh clone. Tovu's failure mode was `openContentDb` refusing to create its parent and
booting into `SQLITE_CANTOPEN`. Zana's equivalent has not been measured — `local-session.ts:149`
does `mkdir(projectRoot, { recursive: true })`, which would create it. So track the README for
documentation and discoverability, and note that the hard boot-failure argument is Tovu's, not
verified here.

**Also: fix `.zana-data`'s scope.** `.gitignore:20-21` ignores `.zana-data/` wholesale, which is
correct for what it should hold (event log, journal, discovery record, `runtime/`) — and is exactly
why the generated app must move out of it. A site is not server runtime state.

---

## 6. Should Zana run one process per site, the way Tovu-Runner did?

**Split the answer, because the system already does.**

**Control plane — one process.** The registry, the HTTP surface, agent runs, and the admin API stay
in the single `createLocalNodeDaemon` host (`main.ts:151-162`). Tovu-Runner needed N processes for a
reason Zana does not have: each of its children was a **full Tovu server**, with its own
`content.db` bound at boot by `resolveSiteRoot`. Zana's control plane binds no site at boot —
grep-verified, there is no `resolveSiteRoot` equivalent anywhere in `apps/server/src`, and the two
process-global paths that exist (`dataDir` at `main.ts:31`, `workspaceDir` at `:41`) are server
state, not site state. Holding N site roots in a map costs nothing.

**Data plane — already N processes, and that is where isolation lives.** Each site's dev server is
its own child, spawned with that site's directory as cwd (`local-session.ts:198-201`,
`spawnInProject(…, { cwd: projectRoot, … })`) on its own allocated port
(`local-provider.ts:154-173`). Zana is therefore *already* one-process-per-site in the only place it
matters, and the local driver's own header is candid that this is not a security boundary
(`local-provider.ts:4-27`) — real isolation arrives by swapping the driver for E2B, not by adding
control-plane processes.

**The one thing that would force a re-architecture, and it is an open question for the owner.**
`@jini-ai/sqlite`'s `openDatabase` is a module singleton that silently closes the previous
connection when asked for a different file — quoted from Zana's own installed copy in
`20-tovu-runner-app-registry-prior-art.md` §1.5 (`connection.js:10-33`):

```js
let dbInstance = null;
if (dbInstance && dbFile === file) return dbInstance;
if (dbInstance) closeDatabase();          // <- silently severs the previous connection
```

**If a Zana site ever gets its own `content.db` opened through that helper, one process cannot hold
two of them, and the control plane must split into one process per site — i.e. become
Tovu-Runner.** Today nothing in Zana opens a per-site database, so the recommendation stands. But
this is the hinge, and it should be decided deliberately rather than discovered. See §11, Q2.

---

## 7. How this lands on `SandboxProviderPort`

### 7.1 What `projectName` becomes: it moves to the constructor, one provider per site

Today `LocalSandboxProviderConfig.projectName` (`local-provider.ts:79`) is pinned to a single
literal at the one construction site:

```ts
// apps/server/src/main.ts:145-148
const sandboxes = createLocalSandboxProvider({
  rootDir: path.join(dataDir, 'sandboxes'),
  projectName: 'app',
});
```

The port itself offers no place to put an id. Verified from Jini source, not from a comment
(`Jini/packages/sandbox/src/core/ports.ts:223-226, 235-237`):

```ts
export interface BootOptions {
  readonly template?: string;
}
export interface SandboxProviderPort {
  boot(options?: BootOptions): Promise<SandboxSession>;
}
```

Two ways forward, and the port's own doc picks one (`ports.ts:218-222`): *"provider-specific options
(an E2B API key, a local working directory root) belong on each adapter's own constructor or options
type, not here — folding them in would make `core` describe backends it can't see."*

**Recommendation: one provider instance per site, constructed with that site's `rootDir`. Do not add
an id to `BootOptions`.** It requires zero changes to Jini, keeps the E2B swap a one-line
substitution — `createE2bSandboxProvider(config: E2bProviderConfig = {}): SandboxProviderPort`
(`Jini/packages/sandbox/src/e2b/provider.ts:73`) has the identical `(config) => Provider` shape,
verified — and puts the keyed pool where §7.3 of the reuse plan says the missing piece belongs:
above the port, in Zana.

`rootDir` becomes `<sitesRoot>/<siteId>` and `projectName` becomes the constant `'app'`, so the
project root resolves to `sites/<siteId>/app` through the existing
`resolveInsideRoot(config.rootDir, config.projectName ?? …)` at `local-provider.ts:149-152`.

**One real bug this design introduces if implemented naively, and it must not be missed.** The
port-collision guard is per-provider-instance:

```ts
// apps/server/src/local-provider.ts:143
const reservedPorts = new Set<number>();
```

Its doc (`:134-142`) explains that `allocatePort` probes by binding port 0 and closing it, so
*"between the probe and the dev server actually binding, the OS is free to hand the same port to the
next probe"*, and the shared `reserved` set is what closes that window — noting pointedly that *"two
apps previewing at once is Stage 5b's whole point, so this matters before that stage exists."* **N
providers means N independent sets, and the race comes straight back — precisely at the moment the
feature that needs it ships.** Fix: add `reservedPorts?: Set<number>` to
`LocalSandboxProviderConfig`, owned by the site pool and passed to every provider it constructs.
Small, Zana-local, and the kind of thing that is invisible until two sites boot in the same second.

### 7.2 What the registry record holds

Adapted from Tovu-Runner's row (`20-…-prior-art.md` §1.1–1.3, §6.2), keeping every column whose
absence would cost a probe, dropping what is Electron- or Tovu-specific.

| Column | Why |
|---|---|
| `id` TEXT PK | folder name; the URL segment; `SITE_NAME_PATTERN` |
| `display_name` TEXT | free text, not a path |
| `site_dir` TEXT **UNIQUE** | filesystem-level "two sites cannot be one folder" |
| `preview_port` INTEGER **UNIQUE** CHECK 1..65535 | last line of defence behind the allocator |
| `template_id` TEXT | Zana has real templates today (`LOCAL_VITE_REACT_TEMPLATE`) and Vue/Angular on the roadmap |
| `desired_state` TEXT | what the operator asked for |
| `status` TEXT | what is actually true |
| `status_detail` TEXT | why, for a failure |
| `process_generation` INTEGER | increments per launch; names `logs/<generation>.log` so a restart does not overwrite the previous boot's log |
| `last_pid` INTEGER | the reconcile probe's starting point |
| `created_at`, `updated_at` TEXT | |

**Keep `desired_state` and `status` as separate columns.** The prior-art report calls this *"the
single most reusable modelling decision in the file"* (§1.3) and it is: it preserves the difference
between "the operator stopped this" and "this crashed," which is what makes auto-start a later
*decision* rather than a later *migration*.

**Drop** `tovu_site_id`, `tovu_workspace_id`, `database_kind`, `database_label`,
`provider_secret_ref` — all Tovu-Runner-specific, and the last three only return if §11's Q2 is
answered "yes, per-site databases."

**Two shapes, not one** (§1.4): the persisted row is server-internal and carries `last_pid`; the DTO
the admin and Studio see does not. *"A pid on the wire buys the client nothing and hands a
browser-reachable surface a number the server acts on destructively."*

**Where it lives:** `<dataDir>/` — server state, not site state. A site's own folder must stay
self-contained and portable (`sites/README.md:62-66`), and a row about *which port this machine
assigned* is not portable. Corollary from §1.5 of the prior-art report: make "this file is the only
caller of `openDatabase` in the server process" a stated invariant in the registry's header, because
the failure mode is silent.

### 7.3 The route contract, and the breaking changes

Today all five routes are singular and hold their state in one closure
(`sandbox-routes.ts:290-292`):

```ts
let session: LocalSandboxSession | null = null;
let previewUrl: string | null = null;
let booting: Promise<string> | null = null;
```

| Today | Becomes |
|---|---|
| — | `GET /api/sites` — the list + registry snapshot |
| — | `POST /api/sites` — create; `DELETE /api/sites/:siteId` |
| `GET /api/sandbox/state` (`:326`) | `GET /api/sites/:siteId/sandbox/state` |
| `POST /api/sandbox/boot` (`:333`) | `POST /api/sites/:siteId/sandbox/boot` |
| `GET /api/sandbox/files` (`:352`) | `GET /api/sites/:siteId/sandbox/files` |
| `GET /api/sandbox/file` (`:365`) | `GET /api/sites/:siteId/sandbox/file` |
| `POST /api/sandbox/exec` (`:396`) | `POST /api/sites/:siteId/sandbox/exec` |

**The breaking changes, named:**

1. **Biggest one — the single-flight boot guard becomes per-site, or it hands back the wrong app.**
   `ensureBooted` (`:295-310`) caches one `previewUrl` and one in-flight `booting` promise for the
   entire daemon. Keyed by nothing, a concurrent boot of `cars-org` returns `sauna-com`'s preview
   URL to the caller, and `previewUrl !== null` short-circuits every subsequent site's boot to the
   first site's URL. **This is a silent wrong-answer bug, not a crash**, and it is the single most
   important line in this section. The map must be keyed by `siteId` and the single-flight must be
   per key.
2. **`stop()` tears down one session (`:437-445`); it must tear down all of them.** Its own comment
   says why it exists — *"Without this the daemon exits and leaves Vite running, holding the
   allocated preview port and a filesystem watcher, until the operator finds and kills it by hand"*
   — and with N sites that leak is N-fold. `onShutdown: () => sandboxRoutes.stop()`
   (`main.ts:161`) is the one caller and does not change shape.
3. **A new error code, distinct from the existing one.** `409 SANDBOX_NOT_BOOTED` (`:315`) gains
   sibling `404 SITE_NOT_FOUND`. They must not collapse: "no such site" and "this site exists but is
   not running" send an operator to different actions.
4. **`createSandboxRoutes({ provider })` (`:287-289`) becomes `createSandboxRoutes({ pool })`** —
   the pool owns provider construction, since a provider is now per-site. The narrowed
   `LocalSandboxProvider` type stays for the reason `:266-278` gives: `GET …/file` needs
   `session.projectRoot` to refuse an escaping path at the boundary.
5. **Every Studio call site changes.** `apps/studio/src/data/sandboxClient.ts` hardcodes all five
   paths (`:190`, `:209`, `:225`, `:253`, `:282`), and Studio must learn which site it is editing —
   a new piece of client state that does not exist today.

**Unchanged and worth saying so:** every route stays behind the bearer gate, because
`httpExtensions` runs after the host's security middleware and `security.ts`'s `OPEN_PROBE_PATHS`
is not touched. `sandbox-routes.ts:16-20` states the rule — *"Nothing here may be added to that
exempt list: `POST /api/sandbox/exec` runs commands as the server's OS user"* — and adding a
`:siteId` segment must not become an excuse to revisit it.

### 7.4 One new security surface

`projectName` is a server-chosen constant today (`main.ts:147`). Once it comes from a URL segment it
is **untrusted input reaching a path join**. `resolveInsideRoot` (`project-root.ts:29-38`) does hold
— it resolves and rejects anything landing outside the root, which blocks `..` and absolute paths —
but it should not be the only layer. **Validate `:siteId` against `SITE_NAME_PATTERN` at the route
boundary, before any path is built**, exactly as Tovu does at `site-registry.ts:108-114`. The
character class rejects `.` outright and produces a better error than a traversal refusal. Two
layers, same as Tovu; and note what `project-root.ts:11-17` is honest about — it does **not** stop a
symlink inside the root pointing out of it.

---

## 8. The identity invariant, which this design forces a decision on

`20-…-prior-art.md` §6.4 establishes that **Zana cannot make an argv-based identity proof today**:
the port travels as `env.PORT` (`local-provider.ts:179`) and environment variables do not appear in
`ps -o command=`, while the app id is the child's cwd, which is not in the command line either. An
argv proof would match nothing.

This design makes that decision urgent rather than theoretical: with one site you can get away with
"whatever is running is ours"; with N you cannot, because reclaiming an orphan means killing a pid,
and killing the wrong pid is unrecoverable.

**Recommendation (following §6.4's own): do both.** Move the port into argv —
`startProcess('npm', ['run', 'dev', '--', '--port', String(port)])`, which Vite accepts — *and*
corroborate with cwd read out of band (`lsof -a -p <pid> -d cwd -Fn`), where the site id in the path
is unique by construction. Fail closed on either. The runtime pin added 2026-09-05
(`sandbox/runtime.ts`) helps by making the command line a stable absolute Node path, but supplies
neither the id nor the port.

---

## 9. Migration path — five stages, each leaving the system working

Ordering constraint: **the directory move comes first**, because every later stage writes into the
new location and doing it last means migrating twice.

**Stage M1 — Move the site out of the product package. One site, no registry, no route changes.**
Introduce `ZANA_SITES_DIR` (default `<repoRoot>/sites`), add `sites/README.md`, add `sites/*` to
`.gitignore`. `main.ts:145-148` becomes `rootDir: path.join(sitesRoot, 'app')`, `projectName: 'app'`
— so the project root moves from `apps/server/.zana-data/sandboxes/app` to `sites/app/app`. Nothing
else changes; `/api/sandbox/*` is untouched; Studio is untouched.
*Working system:* identical behaviour, app no longer inside the product package.
*Verify:* boot, confirm the preview answers, restart, confirm the files are still there (the warm-boot
property `sandbox-routes.ts:214-217` depends on).

**Stage M2 — Rename the site, add `site.json`.** `sites/app/` → `sites/<real-id>/`, write the commit
marker. Pin the id in one server-side constant. This is the smallest possible step that makes a site
*identifiable*, and it is separate from M1 so a rename bug cannot be confused with a move bug.
*Working system:* one named site.

**Stage M3 — The registry, still one site.** Add the table from §7.2 and the site pool that owns
provider construction (with the shared `reservedPorts` set). Add `GET /api/sites`, which now answers
truthfully with exactly one row. Add `reconcile()` at boot before any route is mounted, ported per
§6.5 of the prior-art report, with the identity proof from §8 landed first — plus the
spawn-a-real-process test §5.4 of that report calls the most important thing not to copy the absence
of. **Keep `/api/sandbox/*` mounted, resolving to the single registry row.**
*Working system:* Studio unchanged; the daemon now survives a restart with knowledge of its app.

**Stage M4 — Route contract flips to id-addressed. Breaking.** Mount
`/api/sites/:siteId/sandbox/*`, key the boot map and its single-flight, make `stop()` iterate. Update
`apps/studio/src/data/sandboxClient.ts`'s five paths and give Studio a current-site. Retire
`/api/sandbox/*` — since Studio is the only client and both ship together, a compatibility shim
buys nothing.
*Working system:* one site, addressed by id, everything green.
*Verify:* create a second site by hand, boot both, confirm two distinct preview URLs and that
tearing one down leaves the other running — Stage 5b's own acceptance test.

**Stage M5 — Create/delete, and the admin against the real server.** `POST /api/sites`,
`DELETE /api/sites/:siteId` (delete the row **last**, after the filesystem work, per §6.7 — a crash
midway leaves a visible app with missing files rather than an invisible directory nothing can reach).
Point `apps/admin`'s existing Sites screen at these instead of `mock-backend.ts`: it already renders
list/create/activate (`api.ts:2988-3002`), so the work is mapping the response shape and replacing
"activate = restart" with "activate = navigate," since Zana has nothing to restart.
*Working system:* N sites, operable from the admin.

This is Stage 4 and Stage 5b of `12-server-reuse-plan.md` interleaved rather than sequenced, and the
interleaving is deliberate: the Sites screen is the one admin vertical whose backend the app registry
already has to build, so doing it first makes the registry's shape immediately observable instead of
waiting for the whole product API.

---

## 10. Open questions — decisions for the owner, with my recommendation

> **DECIDED 2026-09-05 by Leona. Q1 and Q2 are settled; Q3–Q5 remain open.**
>
> **Q1 — DECIDED: one site = one app.** `sites/<id>/app/`. The `apps/<appId>/` nesting is not
> built. Two sites is how you express two apps.
>
> **Q2 — DECIDED: one process per site**, the Tovu-Runner shape, and per-site data.
>
> This is a *stronger* choice than §10's own recommendation, and it simplifies the design rather
> than complicating it. §6 framed the singleton as a constraint to escape: `@jini-ai/sqlite`'s
> `openDatabase` cannot hold two site connections in one process, so the recommendation was to
> bypass it with a direct `better-sqlite3` handle per site. **With one process per site that
> bypass is unnecessary.** Each site process holds exactly one site database and may use
> `openDatabase` normally, as designed, with no special case and no second way of opening a
> database to explain to the next reader.
>
> What it costs, stated plainly: a supervisor process, a port per site, and the reconciliation
> problem — which is precisely why `reports/20-tovu-runner-app-registry-prior-art.md` was mined.
> The four-outcome `reconcile()` and the argv identity proof are now load-bearing, not reference.
>
> **Q3 — DECIDED: sites are CUSTOMER code.** Leona: *"the different sites would be the different
> customer code, vibe-coded apps they're building."* This confirms §5's reversal — Zana gitignores
> `sites/*` and each `sites/<id>/app/` carries its own git repo. Tovu's tracked model does not
> apply, because Tovu's sites are Leona's own; Zana's are not hers to commit.
>
> Consequences that follow and are not optional: a customer's source must never be committed into
> Zana's history even by accident; `local-provider.ts`'s "NOT a security boundary" header stops
> being a dev-time disclaimer and becomes the gating item for hosting anyone else's code; and the
> current location of the generated app INSIDE the product package (`apps/server/.zana-data/
> sandboxes/app/`) is now a correctness problem, not just an aesthetic one.
>
> **Q-DB — DECIDED: every site gets its own SQLite, via `better-sqlite3`, same as Tovu.**
> Leona: *"does every site have its own SQLite to start off with? It should be able to switch to
> a Supabase database later if they have a token. But right now it should default to
> better-sqlite3, same as Tovu."*
>
> So per-site data is a file inside the site's own directory, which is what makes a site folder
> self-contained and portable — the property Tovu's `sites/` split exists to protect. With one
> process per site, that file is opened the ordinary way; there is no singleton to work around.
>
> **The forward-looking half is the part with a design consequence.** "Switch to Supabase later
> if they have a token" means the storage backend must be a PORT from the start, chosen per site
> from its own config, not a hardcoded `better-sqlite3` import scattered through the code. This is
> the same argument `12-server-reuse-plan.md` §7.3 makes for `SandboxProviderPort` and that
> `local-provider.ts`'s header records: what cannot be retrofitted is the port, not the driver. A
> codebase that reached for SQLite directly has to be rewritten to gain Postgres; one that went
> through a port swaps a driver.
>
> Do NOT build the Supabase driver now. Build the port, ship the SQLite driver behind it, and let
> the second driver prove the seam when someone actually has a token.
>
> **This makes §8's identity invariant a blocker rather than a note.** Zana cannot make the argv
> proof today: the port travels via `env.PORT` and the app id is the child's cwd, and neither
> appears in `ps -o command=`. A per-site supervisor that cannot prove which process is whose is
> the failure mode Tovu-Runner spent 884 lines learning about. Fix that before Stage 5b.


**Q1. Is a "site" one app, or can a site hold several?** I have assumed **one site = one app**
(`sites/<id>/app/`). The alternative — `sites/<id>/apps/<appId>/` — buys a "staging and production
of the same site" story and costs a level of nesting everywhere. *Recommendation: one app per site
now.* Two sites is the cheaper way to express two apps, and the extra level is addable later without
moving the first one.

**Q2. Does a Zana site get its own database?** This is the hinge of §6. If per-site data goes
through `@jini-ai/sqlite`'s `openDatabase`, one process cannot hold two connections, and the control
plane must split per site — which is Tovu-Runner. *Recommendation: yes to per-site data, no to
`openDatabase`.* Open each site's SQLite file directly (`better-sqlite3`) from the registry layer,
and keep `openDatabase` reserved for the one server-level database, as a stated invariant. **This
needs a decision before Stage 4, not during it.**

**Q3. Tracked or ignored — do you agree with the reversal?** §5 recommends ignoring `sites/*` in
Zana's repo and giving each `app/` its own git repo, which is the opposite of what Tovu concluded
for itself on 2026-08-31. The reasoning turns entirely on "a Zana site is someone else's code." If
Zana's sites are only ever *your own* demo apps, Tovu's tracked model is better and the deploy story
is simpler.

**Q4. Does the operator admin and the site's own admin share one URL space?** One shell is settled;
whether sauna.com's owner ever sees the Sites screen is not. *Recommendation: same shell, permission
-gated* — Tovu already gates its sites routes on `system.read`/`system.write`
(`routes/system/sites.ts:24-29`) rather than building a second app, and it explicitly reused the two
existing permissions rather than inventing a third.

**Q5. Does Studio edit one site at a time, or several?** Affects whether "current site" is a URL
segment in Studio too or a persisted preference. *Recommendation: URL segment*, matching the API, so
two browser tabs can hold two sites without fighting over one stored value.

---

## 11. Where I am uncertain, and the cheapest experiment for each

1. **Whether `apps/admin/src/features/entities/` can render from a runtime-fetched descriptor set
   without structural change.** I read the registry and the descriptors but not the render path, and
   §3's request-time-registry recommendation depends on it. *Cheapest test:* in
   `entity-registry.ts`, replace the literal registry with one built from a hardcoded JSON blob
   parsed at module load. If the Recipes screens still render, the descriptors are already data and
   only the *timing* has to move. About an hour, no server work.
2. **Whether `sites/` must exist before boot in Zana, as it must in Tovu.** Tovu's argument is
   `openContentDb` refusing to create its parent (`sites/README.md:7-9`). Zana's
   `local-session.ts:149` does `mkdir(…, { recursive: true })`, so the failure may not transfer.
   *Cheapest test:* delete `sites/`, boot, `POST …/boot`. One minute, and it decides whether the
   tracked README is load-bearing or merely documentation.
3. **Whether Vite honours `-- --port <n>` under the pinned runtime** (§8's option 1).
   `runtime.ts` rewrites `npm` to `<nodeBin> <npmCli> …`, so the argument has to survive two hops.
   *Cheapest test:* one `POST /api/sandbox/exec` running the dev command with the flag, then
   `ps -ww -p <pid> -o command=` and look for the port. Ten minutes, and it settles the identity
   invariant that everything in §7.2's `last_pid` column depends on.
4. **Whether two concurrent boots actually collide on a port without a shared reserved set** (§7.1).
   I am reasoning from `local-provider.ts:134-142`'s own doc plus the code, not from a reproduction.
   *Cheapest test:* two providers with separate reserved sets, `Promise.all` two boots, in a loop.
   If it never collides the fix is still correct but not urgent; if it does, it is a Stage-M4
   blocker.
5. **`apps/desktop/` was not read.** It constructs the sandbox runtime
   (`apps/desktop/src/sandbox-runtime.ts` per the historical Jenzi backlog (current in JPL)) and therefore probably also decides a data
   directory. If it hardcodes a path under the app bundle, `ZANA_SITES_DIR` needs a desktop answer
   that this report does not give. *Cheapest check:* grep that package for `ZANA_DATA_DIR`.

---

## 12. Handoff contract

**Inputs used:** Tovu `sites/README.md`, `.gitignore`, `platform/site-dir/{site-root,site-registry,active-site,index}.ts`,
`server/inbound/admin-http/routes/system/sites.ts`, `server/runtime/composition/site-switcher-enabled.ts`
(all read-only); Zana `apps/server/src/{main,sandbox-routes,security}.ts`,
`apps/server/src/sandbox/{local-provider,local-session,project-root}.ts`, `.gitignore`,
`apps/admin/src/{lib/api.ts,panels.tsx,entity-registry.ts,features/sites/rules.ts,dummy-recipes-app/entity-ports.ts}`,
`apps/studio/src/data/sandboxClient.ts`; Jini `packages/sandbox/src/core/ports.ts`,
`packages/sandbox/src/e2b/provider.ts`; reports `20-tovu-runner-app-registry-prior-art.md`,
`.local-artifacts/zana-gap-analysis-2026-09-04/12-server-reuse-plan.md`; the historical Jenzi backlog (current in JPL).

**Output summary:** `sites/<id>/{site.json,app/,data/,logs/}` at the repo root, gitignored, with each
`app/` its own git repo. One admin shell, never one per site. Site selection moves from the process
environment to the request path; one env var (`ZANA_SITES_DIR`) survives, the `TOVU_*_DIR` family
does not. One `SandboxProviderPort` provider per site, constructed with that site's root, keyed pool
above the port, no Jini change. `/api/sandbox/*` → `/api/sites/:siteId/sandbox/*`. Five-stage
migration, each stage shippable.

**Risks:**
- The keyed single-flight (§7.3 item 1) is a silent wrong-answer bug if missed, not a crash.
- The shared `reservedPorts` set (§7.1) regresses exactly when the feature that needs it ships.
- The identity invariant (§8) must land before `reconcile()` can kill anything.
- Q2 (per-site databases via `openDatabase`) can invalidate the one-process control plane.

**Suggested next assignee:** Coordinator, to put Q1–Q5 to the owner. Then Programmer for Stage M1,
which is small, self-contained, and unblocked by every open question above.

**Constitution check:** not run — `ADS-memory/governance/constitution.md` was not read for
this task, and this is a design report rather than a pipeline ADR. If this is promoted to an ADR, the
Article-by-article gate is still owed.
