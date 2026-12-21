# Onboarding / Create-Project Flow — Spec for Zana

- Agent: CodeBase Analyzer (Execution)
- Date: 2026-09-05
- Target: `/Users/la/Programming/Tovu-Runner` (read-only; nothing modified, built, or run; the running
  `:5174` instance was not touched)
- Purpose: reverse-engineer Tovu-Runner's "Create website" onboarding flow and turn it into an
  implementable spec for Zana's own create-project dialog
- Status: design/spec only. No Zana code was written.

---

## Sampling Notice

**Read in full:** Tovu-Runner `src/renderer/CreateWebsiteOnboarding.tsx` (257 lines — the entire
onboarding screen); `src/contracts/project.ts` (79 lines); `src/main/secure-credentials.ts` (68
lines — the credential vault, in full); relevant slices of `src/renderer/App.hooks.ts` (lines
1000–1210: `computeCanCreate`, `buildCreateProjectInput`, `siteSlug`, `useCreateWebsiteForm`,
`useProjectMutations`) and `src/main/project-provisioner.ts` (lines 94–520: `createProject`,
`createProjectUnserialized`, `startProjectUnserialized`) and `src/main/tovu-cli.ts` (lines 280–348:
`runTovuInit`); `src/main/main.ts` (lines 213–370: the project IPC handlers, `openCredentialVault`
call site, `instancesRoot`/`logsRoot`/`vaultPath` construction); `src/renderer/App.tsx` (grep-located
wiring: `CreateWebsiteHost`, `onBack={cancelCreate}`, `onCreate={handleCreate}`).

**Zana files read in full, current state:** `apps/desktop/src/project-contracts.ts`,
`apps/desktop/src/project-registry.ts`, `apps/desktop/src/project-ports.ts`,
`apps/desktop/src/project-identity.ts`, `apps/desktop/src/project-process.ts`; `apps/desktop/src/
project-supervisor.ts` (lines 82–260ish: `create`, `start`, `stop`, `remove`, `reconcile`);
`apps/desktop/src/renderer/components/CreateProjectDialog.tsx` and `.hooks.ts`; grep-verified wiring
in `apps/desktop/src/main.ts`, `apps/desktop/src/preload.ts`, `apps/desktop/src/renderer/
App.hooks.ts` (`createAndOpenProject`); `apps/server/src/security.ts` (in full, for the token-storage
invariant); `ADS-memory/reports/20-tovu-runner-app-registry-prior-art.md` and
`21-multi-site-architecture.md` (in full); the historical Jenzi backlog (current in JPL) (tail).

**Not read:** Tovu-Runner's `ProjectGrid.tsx` (the list view, not the onboarding form — out of
scope), `fleet-chat-*` (unrelated), `tovu-cli.ts`'s Node-discovery apparatus (already ruled
Electron-only tax by report 20 §5.1), Zana's `apps/server/src/sandbox/*` internals beyond what was
needed to confirm the per-project daemon architecture (already covered exhaustively by reports 20–21
and not touched by this change).

**Correction to the dispatch's own framing, found mid-task and important for scope.** The dispatch
asked to spec against `apps/server/src/sandbox/local-provider.ts` and report 21's `sites/` model, on
the assumption that onboarding would be built against that layer. **It will not be.** Since report 21
was written, a different, higher layer has been built and is live: `apps/desktop/src/
project-supervisor.ts` already implements almost everything report 21 spec'd — one JSON-file registry
(`project-registry.ts`), UUID-keyed project directories, the argv identity proof
(`project-identity.ts`), a shared-reserved-set port allocator (`project-ports.ts`), boot-time
reconcile — and a real create-project dialog already exists at `apps/desktop/src/renderer/
components/CreateProjectDialog.tsx` + `.hooks.ts`. **Each "project" at this layer is a full,
separate `apps/server` daemon process** (`project-process.ts:8-19`: `spawn(...resolveServerEntry...)`
with its own `ZANA_DATA_DIR` and `PORT`), not a call into the shared daemon's sandbox routes. This
is report 21's Q2 decision ("one process per site") already built, one level above where the
dispatch pointed. **This spec targets that live layer**, because that is what the current
`CreateProjectDialog` — today collecting only `{ name }` — has to grow into to match the frozen
contract. Section 9 gives the file-by-file diff against it.

**Confidence:**
- Tovu-Runner's onboarding UI, fields, and validation: **High** (read the whole form file and its
  backing hook verbatim).
- Tovu-Runner's submit sequence and database-choice consequences: **High** (read
  `createProjectUnserialized` end to end, including the branch that never runs `tovu init`).
- Tovu-Runner's credential storage: **High** (read `secure-credentials.ts` in full; it is 68 lines).
- Zana's current create/start split: **High** (read every file in the chain: dialog → hook →
  preload → IPC → supervisor → process spawn).
- The recommended extension (Section 9): **Medium-High** — it is a design built on verified seams,
  not yet reviewed by Software Architect.

---

## 1. Tovu-Runner's flow, screen by screen

**One screen, not a wizard.** `CreateWebsiteOnboarding` (`CreateWebsiteOnboarding.tsx:140-256`) is a
single scrolling form inside a full-screen section, reached by a "+ Create website" button
(`App.tsx:863`) that swaps the fleet grid for this form in place (`App.tsx:765-777`,
`CreateWebsiteHost`) — not a modal, not a route change, not a multi-step wizard. Three sections
stack vertically inside one `<form>`:

1. **Website details** — one field: name.
2. **Database** — a 3-way radio (sqlite / supabase / custom), with conditional fields appearing
   under the selected option.
3. **Instance copy** — a *read-only* summary (template, version, "port: assigned automatically",
   workspace = the derived slug). Nothing here is editable; it exists to tell the operator what is
   about to happen, not to collect more input.

Footer: Cancel + a single submit button, "Create local instance" (`isSubmitting` swaps its label to
"Creating…" and disables it — `CreateWebsiteOnboarding.tsx:247-249`). **Nothing is skippable except
the two conditional vendor sections**, which only render once their radio is selected. The name and
a valid database configuration are both required to enable submit (§2).

---

## 2. Every field

| Field | Type | Required | Validation | Default | Where |
|---|---|---|---|---|---|
| Website name | text | Yes | Non-empty *after* `siteSlug()` derivation (see below) — not on raw length | none (autofocused, empty) | `CreateWebsiteOnboarding.tsx:190-201` |
| Database kind | radio: `sqlite` / `supabase` / `custom` | Yes (always has a value) | n/a — one is always selected | `sqlite` | `App.hooks.ts:1141` |
| Supabase project URL | text (`inputMode="url"`) | Only gates submit when `supabase` selected | `.trim().length > 0` — **no URL-shape check at all**, any non-empty string passes | empty | `CreateWebsiteOnboarding.tsx:76-78` |
| Supabase API key | password, **uncontrolled** (ref, not state) | Only gates submit when `supabase` selected | presence-only (`hasSupabaseKey` tracks "was anything typed", not the value) | empty | `CreateWebsiteOnboarding.tsx:80-89`, `App.hooks.ts:1152,1169` |
| Custom provider name | text | Only gates submit when `custom` selected | `.trim().length > 0` | empty | `CreateWebsiteOnboarding.tsx:97-98` |
| Custom connection string/endpoint | text | Only gates submit when `custom` selected | `.trim().length > 0` — no format check | empty | `CreateWebsiteOnboarding.tsx:101-102` |
| Custom credential | password, uncontrolled | **Optional even when `custom` selected** | none — tracked but never gates `canCreate` | empty | `App.hooks.ts:1148-1149` |

**The name field derives a slug live**, shown as a hint under the input ("Workspace folder:
`<slug>`") — `CreateWebsiteOnboarding.tsx:198-200`. The derivation, run on every keystroke both for
the hint and for validation (`App.hooks.ts:1100-1106`):

```ts
export function siteSlug(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
```

**The exact submit gate** (`App.hooks.ts:1058-1067`, pure, unit-testable with no React):

```ts
export function computeCanCreate(input: {
  slug: string; database: DatabaseProviderKind; supabaseReady: boolean; customReady: boolean;
}): boolean {
  if (input.slug.length === 0) return false;
  if (input.database === 'sqlite') return true;
  return input.database === 'supabase' ? input.supabaseReady : input.customReady;
}
```
where `supabaseReady = url.trim().length > 0 && hasSupabaseKey` and
`customReady = provider.trim().length > 0 && connection.trim().length > 0` (credential not required).

**Two passwords never touch React state.** `supabaseKeyRef`/`customCredentialRef` are DOM refs read
only at submit time (`refValue()`, `App.hooks.ts:1053-1055`) and explicitly cleared immediately after
reading, before the async call (`App.hooks.ts:1172-1175`) — "so the DOM never holds the secret longer
than it takes to read it, even if the submit fails." This is the one piece of defensive design in
this form worth copying verbatim.

**No display-name uniqueness check anywhere in the form.** Two websites can be named identically;
only the derived *slug* is deduplicated, and only server-side (§4).

---

## 3. The database choice — what each option actually does

This is the section with the sharpest finding.

**`sqlite`** is the only option that is actually implemented end to end. Selecting it runs the real
provisioning path: `tovu init` scaffolds a site on disk, then the process launches (§4).

**`supabase` and `custom` are UI-complete and backend-unimplemented.** Read verbatim from
`project-provisioner.ts:341-374`:

```ts
if (input.database.kind !== 'sqlite') {
  let providerSecretRef: string | null = null;
  if (input.database.endpoint || input.database.credential) {
    providerSecretRef = deps.vault.save(id, {
      endpoint: input.database.endpoint,
      credential: input.database.credential,
    });
  }

  deps.registry.insertProject({
    id, slug, displayName: input.displayName, installDir, port,
    templateId: 'starter', templateVersion: null, tovuSiteId: null, tovuWorkspaceId: null,
    databaseKind: input.database.kind, databaseLabel: input.database.label ?? null,
    providerSecretRef,
    desiredState: 'stopped',
    status: 'blocked',
    statusDetail: 'Tovu does not support this database provider yet.',
    processGeneration: 0, lastPid: null, createdAt: now, updatedAt: now,
  });
  deps.registry.recordEvent(id, 'blocked', 'Vendor DB provider not yet supported by Tovu');
  return toProjectRecord(deps.registry.getProject(id)!);
}
```

**What this means concretely:** picking Supabase (or Custom), typing a real credential, and clicking
submit —
1. **allocates and permanently reserves a real port** (`allocatePort()` already ran before this
   branch, `:338`) that can never be freed except by deleting the project (ports are never reclaimed
   — report 20 §2),
2. **encrypts and permanently stores the credential** in the vault (§3.1) — a real write, not a
   no-op,
3. **creates a database row with `status: 'blocked'`** and no on-disk directory contents (`tovu
   init` is never called on this branch — `installDir` is computed but nothing is ever written to
   it),
4. and returns a `ProjectRecord` that the UI renders as just another card — **with no distinguishing
   treatment from a healthy card at creation time.** The only signal is `statusDetail`, and
   `startProjectUnserialized` refuses outright if it's ever clicked (`:465-467`):
   `"This project's database provider isn't supported yet — it can't be started."`
5. **There is no recovery path.** `'blocked'` is not in `RECONCILABLE_STATUSES`
   (`['starting','running','stopping']`, report 20 §3.1) and nothing else ever changes it. The
   project is permanently inert. The operator's only way out is delete-and-recreate with `sqlite`.

**This is the single most important "what NOT to copy" finding in this report** (expanded in §6):
Zana's brief requires Supabase to actually work — it is the second *real* option, not a placeholder.
Whatever Zana builds must not repeat "accept the input, encrypt it, silently no-op."

### 3.1 Where the credential is stored, and whether customer code can reach it

`secure-credentials.ts`, read in full (68 lines):

- **Location:** `<userDataDir>/vault/credentials.json` (`main.ts:225`) — Electron's app-level
  `userData` directory, **not** inside any project's `installDir`. One JSON file for every project's
  credential, keyed `vault:<projectId>`.
- **Encryption:** Electron's `safeStorage.encryptString`, which is OS-keychain-backed (Keychain on
  macOS, DPAPI on Windows, libsecret on Linux). If encryption is unavailable, the vault refuses to
  open at all (`CredentialVaultUnavailableError`) rather than fall back to plaintext
  (`secure-credentials.ts:19-23`) — a fail-closed default worth keeping.
- **Never crosses IPC to the renderer.** The `read()` method is commented "Main-process-internal
  only: the decrypted credential must never be sent across Electron IPC to the renderer"
  (`:43-44`), and nothing in the traced call graph calls `read()` at all today (unsurprising, since
  nothing downstream ever uses a vendor credential — see §3).
- **Never reaches the generated app's process.** The credential is stored and read only by the
  Electron main process. Since the sqlite-only happy path is the only one that ever spawns a child
  process (`tovu serve`), there is no code path today where a vendor credential is even a candidate
  for being forwarded into a spawned process's environment. This is not because someone reasoned
  about it — it's because the feature that would need to forward it doesn't exist yet — but the
  *shape* (main-process vault, decrypt-on-read only, never serialized into a spawn env) is exactly
  right and directly reusable.

**How this maps onto Zana's actual architecture (found in §9's investigation, not in Tovu-Runner):**
Zana's per-project processes are not thin sandboxed dev servers — they are full `apps/server` daemon
instances, each with their own `ZANA_DATA_DIR` (`project-process.ts:112`,
`env: { ...env, ZANA_DATA_DIR: input.projectDir, PORT: String(input.port) }`). A Supabase token is
*that project's own* secret — its own daemon is the trusted party that should hold and use it, the
same way each daemon already holds its own bearer API token (`apps/server/src/security.ts`). The
customer-facing risk is one level down: **that daemon spawns a sandboxed child (the vibecoded app's
own `npm run dev`) via `apps/server/src/sandbox/local-provider.ts`, and that sandbox child's
environment is built from a fixed allowlist** — `PATH`, `HOME`, `SHELL`, `USER`, `LOGNAME`, `LANG`,
`LC_ALL`, `TMPDIR` (`security.ts:436-440`'s own citation of `local-provider.ts:62`) — **which
excludes the daemon's own API token today for exactly this reason, and must exclude the Supabase
token by the same construction.** Section 9.3 makes this an explicit invariant.

---

## 4. What happens on submit — traced end to end

### 4.1 Tovu-Runner (sqlite path)

`handleSubmit` (`App.hooks.ts:1159-1186`) → `onCreate(input)` prop → `handleCreate`
(`App.hooks.ts:313-326`) → `bridge.createProject(input)` (Electron IPC, `runner:projects:create`,
`contracts/project.ts:68`) → `ipcMain.handle` (`main.ts:339-342`) → `provisioner.createProject`
→ `createProjectUnserialized` (`project-provisioner.ts:334-434`):

1. `id = randomUUID()`
2. `slug = allocateSlug(displayName)` — slugify, then probe `registry.isSlugTaken`, suffixing
   `-2`, `-3`, … on collision (`:100-119`). **Never fails**; a collision only changes the folder
   name, never the (non-unique) display name.
3. `installDir = <instancesRoot>/<id>--<slug>` — the uuid makes this collision-proof regardless of
   the slug.
4. `port = await allocatePort()` — linear scan 3001–4000 (report 20 §2 already flags this as the one
   thing not to copy). **Can throw here, before any row exists** — see §5.
5. Row inserted with `status: 'provisioning'`, `desiredState: 'running'`.
6. `runTovuInit({ dir: installDir, name })` — spawns `tovu init` as a child process, scaffolds the
   site on disk. **This is the slow step.** Failure here (bad disk, `tovu init` crash) marks the row
   `'failed'` with the raw stderr summarized, **and does not clean up any partial directory
   contents** `tovu init` may have already written.
7. `readSiteMeta(installDir)` reads back `.site-meta.json` for the site id.
8. `launchAndTrack(row)` — spawns `tovu serve`, then **`await`s a readiness probe for up to
   `timeoutMs: 20000`** (`project-provisioner.ts:174-179`, `handle.waitUntilReady`), polling every
   200ms. This is the ~20-second cold start named in the brief.
9. The IPC call — and therefore the renderer's `await bridge.createProject(input)` — **does not
   resolve until step 8 finishes.** The submit button says "Creating…" (disabled) for the *entire*
   duration, including the child-process scaffold and the up-to-20s boot wait. There is no
   incremental progress, no log tail, no cancel-that-actually-cancels (§5) — a disabled button is the
   whole of the pending-state design.
10. On success, `handleCreate` appends the returned `ProjectRecord` to state, shows it as
    `lastCreated`, and remounts the form empty (`App.hooks.ts:318-325`).

### 4.2 Zana today — already better, and this matters for the spec

Zana's live `create()` (`project-supervisor.ts:132-157`) does **not** do any of steps 6–9. It is:

1. Validate `name.trim()` non-empty (throws otherwise).
2. `id = randomUUID()`; `projectDir = <sitesRoot>/<id>` (**no slug at all** — the directory name is
   the raw uuid, not `<id>--<slug>`; the human-readable name is purely a registry field, never a
   path segment).
3. `port = await allocateProjectPort()` (bind-port-0-then-close, with a shared `reserved` set — the
   fix report 20 §2.1 recommended over Tovu-Runner's linear scan; already built).
4. `mkdir(projectDir, { recursive: true })` — an **empty** directory. No scaffold happens here.
5. Insert the row with `status: 'stopped'`, `desiredState: 'stopped'` — **not** `'provisioning'`,
   **not** `'running'`.
6. Return immediately. **No daemon spawn happens inside `create()` at all.**

The renderer's `createAndOpenProject` (`App.hooks.ts:159-164`) then opens a tab for the new project
**and separately, without awaiting it**, calls `runAction(created.id, 'start')` — a distinct IPC
verb that spawns the per-project `apps/server` daemon and polls its own discovery record for up to
20 seconds (`project-process.ts:42,131-139`, mirroring Tovu-Runner's own 20s constant almost exactly,
independently arrived at). **The dialog closes as soon as the fast, filesystem-only `create()` call
returns** — sub-second, no network, no child process. The ~20-second cold start happens *after* the
dialog is gone, inside the already-open project tab, using the existing `startingIds`/status-dot
machinery (`App.hooks.ts`'s `runAction`, `openOrStartProject`, `toggleRunning`).

**This is the correct design, already built, and the onboarding spec should not disturb it.** Adding
a storage/database question to `create()`'s input does not need to touch this split — validating and
persisting a storage choice is itself fast (no network call required, see §9.2), so it fits inside
the existing fast path with no new pending-state UI required.

---

## 5. Failure modes

| Failure | Tovu-Runner | Zana today | Recommendation for the storage extension |
|---|---|---|---|
| **Name/slug collision** | Never fails; slug gets a numeric suffix, display name stays as typed (`allocateSlug`, `:112-119`) | No name uniqueness check at all — two identical display names are allowed, harmlessly, since the directory is uuid-keyed | Keep Zana's current behavior (no hard block); consider a soft "a project named X already exists" warning in the UI only — cosmetic, not blocking |
| **Port exhausted** | Throws `'No free port available...'` from `allocatePort()`, **before any row is inserted** — clean failure, nothing to clean up | Same shape: `allocateProjectPort()` can throw before `mkdir`/`insert` — clean failure | No change needed; storage validation should run *after* this, so a doomed create fails on the cheap check first |
| **Bad/unreachable credential** | **Never checked at all.** Silently accepted, encrypted, stored, and the project is permanently `'blocked'` with no retry (§3) | N/A — no credential field exists yet | **Do not repeat Tovu-Runner's dead end.** Validate credential *format* synchronously in `create()` (non-empty token; if `projectUrl` given, well-formed `https://` URL). Defer *connectivity* validation to `start()`, which already has a retriable `'failed'` + `statusDetail` path (§7's recommendation) |
| **Disk failure during scaffold** | Marks row `'failed'` with summarized stderr; **partial directory contents are not cleaned up** (`project-provisioner.ts:400-409`) | Zana's `create()` only does an empty `mkdir` — nothing to partially fail *at create time*. A disk failure during a later scaffold step (out of scope for this spec) would need the same "half-created is visible, not orphaned" treatment `remove()` already gives (filesystem removed before the row, `project-supervisor.ts:226-231`) |
| **User cancels mid-create** | **Does not actually cancel.** `onBack={cancelCreate}` (`App.tsx:165`) only hides the form and bumps a remount key (`App.hooks.ts:332-335`); it does not abort the in-flight `bridge.createProject` promise. The project is created anyway and silently appended to state once the promise resolves, after the operator has already navigated away | `CreateProjectDialog`'s Cancel button is `disabled={submitting}` (`CreateProjectDialog.tsx:29`) — **already better**: the operator cannot click Cancel while a create is in flight at all | Keep Zana's existing disable-during-submit behavior for the storage extension. Do not adopt Tovu-Runner's "cancel that doesn't cancel" |
| **Crash between row-insert and launch** | `'provisioning'` is **not** in `RECONCILABLE_STATUSES` (`['starting','running','stopping']`) — a crash here leaves a permanently-provisioning row with no automatic recovery; report 20 confirms it remains clickable-to-retry only because the UI happens to show a start button for that status | Zana's `create()` has no equivalent long-running "provisioning" window — the only crash gap is between `mkdir` and `registry.insert`, which leaks at most an empty, harmless directory | No new gap introduced by adding storage fields, *provided* credential-vault writes are ordered before the registry insert (see §9.2) so a crash there leaves an orphaned encrypted secret, never a row pointing at a missing one |
| **Worst failure mode found** | **Selecting Supabase/Custom today is a fully-formed dead end**: real port reserved forever, real credential encrypted and stored, a card appears in the grid indistinguishable from a working one at a glance, and the project can never be started — "Tovu does not support this database provider yet." This is the sharpest thing in this report to *not* reproduce, because Zana's brief is the opposite: Supabase must work | — | Section 9 |

---

## 6. What NOT to copy

1. **The Supabase/Custom no-op (§3, §5).** The single most important thing in this report. Do not
   ship a database picker that accepts and encrypts a real credential for an option the backend
   cannot yet act on. If the storage port (report 21 §10 Q-DB) isn't ready when this ships, either
   gate the option out of the UI entirely until it is, or make the failure immediate and honest
   (reject at submit time with a clear message) rather than a silently-created permanent zombie
   project.
2. **Cancel that doesn't cancel** (§5). Zana's dialog already does better (`disabled={submitting}`)
   — do not regress this when adding the storage step.
3. **The two-file slugify duplication.** Tovu-Runner defines `siteSlug()` in the renderer
   (`App.hooks.ts:1100-1106`) purely for the live hint/client-side gate, and a separately-typed
   `slugify()` in the main process (`project-provisioner.ts:100-110`) that actually derives the
   folder name — same regex, two copies, no shared source, no test tying them together. This is the
   same class of unguarded two-file invariant report 20 §5.4 already flagged for the argv identity
   proof. **Not applicable to Zana's current design** (no slug exists at all — directories are
   uuid-keyed), but if a human-readable slug is ever added later, derive it in exactly one place and
   share it, or don't derive it client-side at all and treat the server's value as authoritative.
4. **The linear 1000-port scan** (`PORT_RANGE_START`/`PORT_RANGE_END`, report 20 §2) — already not
   present in Zana; do not reintroduce it for storage-related reasons (there is no new port need).
5. **No format validation on vendor fields.** Tovu-Runner's Supabase URL field accepts literally any
   non-empty string (§2) — not even a `https://` check. Zana's version should validate shape, even
   if it can't validate reachability synchronously.
6. **Storing a credential's fate in a UI-invisible enum value.** `'blocked'` reads, at a glance, like
   any other status dot color choice. If Zana ever needs a similar "this needs attention" state, make
   it visually distinct at creation time, not discoverable only via `statusDetail` text.

---

## 7. The spec — field list and validation for Zana's dialog

Extends `apps/desktop/src/renderer/components/CreateProjectDialog.tsx` (currently name-only).
Single-page form, matching Tovu-Runner's proven shape (no wizard, no multi-step) and Zana's own
existing dialog chrome (small modal, not a full-screen swap — Zana's dialog is already a
`dialog-backdrop`/`dialog` modal, `CreateProjectDialog.tsx:14`, which is a reasonable divergence
from Tovu-Runner's full-screen form given Zana's project count is expected to be smaller per
workspace and the modal pattern is already built and working):

| Field | Type | Required | Validation | Default |
|---|---|---|---|---|
| Name | text | Yes | `.trim().length > 0` (matches today, unchanged) | empty, autofocused |
| Storage kind | radio: `sqlite` / `supabase` | Yes | always has a value | `sqlite` |
| Supabase project URL | text (`type="url"`) | **See open question below** | if provided: parses as `new URL(...)` with `protocol === 'https:'` | empty |
| Supabase token | password, **uncontrolled via ref** (copy Tovu-Runner's pattern exactly — `CreateWebsiteOnboarding.tsx:80-89`, never put a secret in React state) | Yes, when `supabase` selected | non-empty after read | empty |

**No "Custom" option.** Per the dispatch's explicit scope, only `sqlite` and `supabase` are built;
do not add a third radio or its conditional fields — that is what Tovu-Runner's `custom` branch is,
and it inherits the same no-op problem (§3) for zero present value.

**Submit gate**, mirroring `computeCanCreate` but narrower (no `custom` branch):

```ts
function computeCanCreate(input: {
  name: string; storage: 'sqlite' | 'supabase'; supabaseTokenPresent: boolean;
}): boolean {
  if (input.name.trim().length === 0) return false;
  return input.storage === 'sqlite' ? true : input.supabaseTokenPresent;
}
```

**Open question this research surfaces, not silently resolved:** the frozen contract types
`projectUrl` as optional —

```ts
storage: { kind: 'sqlite' } | { kind: 'supabase'; token: string; projectUrl?: string }
```

but a Supabase connection functionally needs *both* a project URL and a key — a token alone (a
Supabase anon/service-role key is an opaque JWT) cannot be resolved to a project endpoint. Unlike
`projectUrl`, nothing about `token` alone lets the storage port find which Supabase project to talk
to. Two ways to read the optionality, and this report cannot tell which was intended:
(a) it's a mistake and `projectUrl` should be required whenever `kind === 'supabase'`, or
(b) it's deliberate forward-compatibility for a future OAuth-style connect flow where the URL is
discovered post-auth rather than typed in, and today's UI should require it anyway pending that flow.
**Recommendation: treat it as required in the UI's `canCreate` gate now** (reading (b) as the
intent, but not relying on it) — a wire type that permits omission costs nothing, while a UI that
lets an operator submit a token with no URL produces a project that can never connect to anything,
which is exactly the Tovu-Runner dead end this report was sent to avoid. Software Architect should
confirm which reading is intended before this ships.

---

## 8. The submit sequence for Zana — spec, not a trace

Fits inside the *existing* fast `create()` call (§4.2) — no new pending-state UI needed:

```
CreateProjectDialog.hooks.ts's submit():
  1. Read the name field (controlled state, as today).
  2. Read the storage kind (controlled state — new).
  3. If supabase: read the project URL (controlled state — new) and the token
     (via ref, read once at submit time, cleared immediately after — copy
     CreateWebsiteOnboarding.tsx:80-89's pattern exactly).
  4. Call onCreate({ name, storage }) — same shape as today, storage is the new field.
  5. Existing behavior unchanged: .then(onClose).catch(setError).

project-supervisor.ts's create(input):
  1. Validate name (unchanged).
  2. Validate storage shape:
     - sqlite: nothing further.
     - supabase: token non-empty; if projectUrl given, valid https URL.
       (Format only — no network call. Keeps create() fast, per §4.2's finding
       that this is load-bearing for the existing UX.)
  3. id = randomUUID(); projectDir = <sitesRoot>/<id>; port = await allocateProjectPort()
     (unchanged).
  4. If supabase: encrypt-and-store the token (+ optional projectUrl) via a new
     main-process-only credential vault (§9.1), BEFORE the registry insert —
     matching Tovu-Runner's own ordering (project-provisioner.ts:342-348) so a
     crash mid-create never leaves a row pointing at a secret that doesn't exist.
     Get back an opaque secretRef; store ONLY the ref in the registry row, never
     the raw token (mirrors ProjectDatabaseSummary's redaction rule already
     established in Tovu-Runner's own contracts/project.ts:20-24 and Zana's own
     Project vs. ProjectRow split in project-contracts.ts's module header).
  5. mkdir(projectDir) (unchanged).
  6. registry.insert(row) with a new storage field: { kind, secretRef? } — never
     the raw credential. status/desiredState unchanged ('stopped'/'stopped').
  7. Return toProject(row) (unchanged) — the Project DTO gains no new secret-bearing
     field; the renderer never needs to know more than storage.kind to render a
     badge, if one is wanted.

createAndOpenProject (unchanged): opens the tab, calls start() without awaiting it.

start() (project-supervisor.ts, extended):
  1. Unchanged: mark 'starting', spawn via startProjectProcess.
  2. New: startProjectProcess's env gains the decrypted secret, injected ONLY
     into this project's own apps/server daemon's env — e.g.
     ZANA_STORAGE_KIND / ZANA_STORAGE_SUPABASE_TOKEN / ZANA_STORAGE_SUPABASE_URL
     — read from the vault by secretRef, decrypted in the Electron main process,
     and merged into the child env the same way ZANA_DATA_DIR/PORT already are
     (project-process.ts:112). This is the one point where the secret leaves
     the vault; it must never be logged (project-process.ts already pipes
     child stdout/stderr to a log file — the daemon's own startup logging must
     not echo this env var back).
  3. Unchanged failure path: a bad credential should surface as status: 'failed'
     with a clear statusDetail (e.g. "Could not reach Supabase with the
     provided token") — reusing the EXISTING retriable failed-state UI, never
     inventing a Tovu-Runner-style permanent 'blocked' status. Retry is
     "operator fixes the credential and starts again" — which requires an
     edit-credential path that does not exist yet (see §9.4, an open gap, not
     solved by this spec).
```

---

## 9. File-by-file, for the UI agent and the core agent

**UI agent** (`apps/desktop/src/renderer/components/`):
- `CreateProjectDialog.tsx` — add the storage radio + conditional Supabase fields, styled to match
  the existing dialog chrome. Follow `CreateWebsiteOnboarding.tsx:66-92`'s conditional-rendering
  pattern for the vendor fields, but only for `supabase` (no `custom` branch — §6).
- `CreateProjectDialog.hooks.ts` — extend `useCreateProjectForm` with `storage`/`supabaseUrl`/
  `supabaseTokenRef`/`hasSupabaseToken` state, `computeCanCreate` (§7), and pass the full
  `CreateProjectInput` (not just `name`) to `onCreate`. Keep the token in a ref, cleared at submit —
  do not add it to `useState`.

**Core agent** (`apps/desktop/src/`):
- `project-contracts.ts` — extend `CreateProjectInput` with the frozen `storage` union (§7's open
  question notwithstanding — implement to the frozen shape, flag the `projectUrl` question
  separately). `Project` DTO: consider whether the renderer needs `storage.kind` at all (a small,
  cheap addition for a future "SQLite/Supabase" badge on the card) — never add `secretRef` or the
  raw token to it.
- `project-registry.ts` — extend `ProjectRow` with `storage: { kind: 'sqlite' } | { kind:
  'supabase'; secretRef: string }`. No new uniqueness constraint needed (a secretRef is 1:1 with its
  owning row by construction).
- **New module**, `project-credential-vault.ts` or similar — port `secure-credentials.ts` almost
  verbatim (§3.1): `safeStorage`-encrypted, one JSON file under the desktop app's own `userData`/
  data dir (never inside any `projectDir`), `save`/`read`/`delete`, fail-closed if
  `safeStorage.isEncryptionAvailable()` is false. `read()` stays main-process-internal, called only
  from `project-process.ts`'s `startProjectProcess` at spawn time — never exposed over IPC.
- `project-process.ts` — `startProjectProcess` gains an optional decrypted-secret-bearing env
  merge, sourced from the vault by the caller (`project-supervisor.ts`'s `start`), not from the
  registry row directly (the row only ever holds the ref).
- `project-supervisor.ts` — `create()` gains the storage validation + vault-write-before-insert
  sequence (§8); `start()` gains the vault read + env injection.

**Explicitly unchanged, and must stay that way:** `apps/server/src/sandbox/local-provider.ts`'s
environment allowlist (`PATH`, `HOME`, `SHELL`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `TMPDIR`) — the
new storage env vars must never be added to it, for the identical reason `JINI_API_TOKEN` is
excluded today (`security.ts:436-440`). This is the concrete, testable form of "a customer's app must
never read another site's credentials" for this feature: the boundary isn't between sites, it's
between a site's own trusted daemon and that same site's own untrusted sandboxed child.

### 9.4 One gap this spec does not close

There is no credential-*edit* path anywhere in the current design (Tovu-Runner has none either — its
"fix" is delete-and-recreate). If a Supabase token is wrong, today's only recovery under this spec is
delete the project and create it again. That is consistent with Tovu-Runner's own limits and with
Zana's current `remove()`/`create()` primitives, but it's worth naming explicitly as an accepted v1
limitation rather than a silent one, since the failure surfaces at `start()` time — after the
onboarding dialog has already closed and the operator has moved on.

---

## 10. Fit against the frozen contract

```ts
window.zana.projects.create(input: {
  name: string;
  storage: { kind: 'sqlite' } | { kind: 'supabase'; token: string; projectUrl?: string };
}): Promise<Project>
```

**The shape is sound and should not be changed.** It already matches what Zana's `create()` can
support today (fast, format-validated, no network call) and cleanly extends the live
`CreateProjectInput`/`ProjectRow`/`Project` split already built. The one thing worth a decision before
implementation is `projectUrl`'s optionality (§7) — not a shape change, a validation-strictness
question, and this report recommends resolving it toward "required in the UI" regardless of how the
type itself is left.

---

## Handoff

**Inputs used:** listed in full in the Sampling Notice.

**Output:** this document. Section 7 is the field list and validation the UI agent needs. Section 8
is the exact submit sequence the core agent needs. Section 9 is the file-by-file change list against
the actual, current `apps/desktop` source. Section 3 and §6 item 1 are the load-bearing findings:
Tovu-Runner's non-sqlite database options are UI-complete but functionally a permanent dead end, and
Zana must not reproduce that shape.

**Risks:**
- The `projectUrl` optionality question (§7, §10) is a real ambiguity in the frozen contract, not
  resolved by this report — flagged for Software Architect / whoever owns the contract.
- The credential vault (§9) is new code with no prior Zana equivalent; Tovu-Runner's
  `secure-credentials.ts` is a good, small (68-line) model to port almost directly, but it has never
  been used for a credential that actually gets read back (§3) — porting it does not inherit any
  proof that the read/decrypt path works end to end. It needs its own test.
- This spec assumes `apps/desktop/src/project-supervisor.ts` and `CreateProjectDialog.*` are the
  correct extension points because that is where live code already sits (§0/Sampling Notice
  correction). If a concurrent agent is mid-refactor of those exact files, this spec's file-by-file
  section (§9) should be re-checked against whatever landed before implementation starts.

**Suggested next assignee:** Software Architect, to resolve the `projectUrl` question and confirm the
vault's placement (desktop app `userData` vs. some other location) against whatever packaging
decisions exist for the desktop shell. Then Programmer, working from §7–§9 directly.
