# Zana session handoff — 2026-09-04/05

Written by coordinator session `zana-fb` at close. Successor: `zana-c8`.

## 1. What Zana is

Open-source Lovable/Bolt. Non-experts describe an app in chat, get a working React app.
**The differentiating bet:** every generated app also inherits a working **admin** via
ports-and-adapters. Lovable/Bolt/Replit all bundle db+auth+deploy; none ships an admin
over your generated data. That gap is the product.

- **Studio** (`Zana/apps/studio`, :5273) — where the app gets vibecoded (React, the views).
- **Admin** (`Zana/apps/admin`, :5373) — manages the app's data/users/media/settings.
- They stay separate, joined only by a modular ports-and-adapters interface.

## 2. Repo state

`app-chassis/` was flattened away. Layout is now:
```
Zana/apps/{studio,admin,daemon}
Zana/packages/{core,db,ai}      # superseded by Jini's kernel; retiring is Leona's call
Zana/AI-Dev-Shop/               # framework, read-only during feature work
Zana/ADS-project-knowledge/     # reports, memory, artifacts
```
Zana is **not a git repo**. Nothing is committed anywhere.

Studio and admin each `npm link`-symlink `@jini-ai/*` into `/Users/la/Programming/Jini/packages/*`
(studio 6, admin 8). Both vite configs carry `server.fs.allow: [__dirname, '../../../Jini']`.

## 3. Reports on disk (this directory)

| File | Contents |
|---|---|
| `01-jini-reuse-inventory.md` | Per-package verdicts, npm publish status |
| `02-tovu-reuse-inventory.md` | Tovu admin decomposed; §7 = Tovu→Jini promotion table |
| `03-zana-current-state.md` | Pre-flatten build status, binding decisions, open decisions |
| `04-product-capability-gaps.md` | Capability matrix vs bolt.diy/open-lovable |
| `05-integration-architecture.md` | Risk register, phase sequence, seam analysis |
| `06-admin-extraction-plan.md` | Vertical-by-vertical extraction plan |
| `07-lovable-internals.md` | Lovable machinery (Sonnet) |
| `08-codex-lovable-bolt-replit.md` | Lovable/Bolt/Replit (Codex 5.6-terra xhigh) |
| `09-*` | Token package + generic entity port designs (in progress) |

Screenshots: `flattened-{studio,admin}.png`, `ports-proof.png`, `studio-*.png`.

## 4. The ports-and-adapters spike — THE decisive result

Code: `Zana/apps/admin/src/dummy-recipes-app/`. **Verdict: works narrowly, doesn't generalize.**

Worked: a dummy Recipes app (Author + Recipe, `Recipe.authorId → Author.id`) implemented the
real `AdminMembersPort` imported from `@jini-ai/admin/core`, registered it, and
`:5373/admin/members` rendered dummy authors with a working Disable write path.

Failed four ways:
1. **All 18 ports are fixed-shape platform capabilities** (Members/Media/Comments/Menus/Forms/
   Settings/SEO/Redirects). **None generic.** `Recipe` had nowhere to go.
2. **The one generic mechanism bypasses ports entirely** — `apps/admin/src/features/collections`
   imports `CONTENT_TYPE_FIELD_KINDS` straight from `lib/api.ts`, never touching
   `@jini-ai/admin/core`. Two disconnected systems.
3. **Ports have drifted from their consumers** — admin's local `MembersPort` (`lib/api.ts:1024`)
   has an extra required `workspaceId` and `{member}`/`{members}` envelopes vs. the package's
   bare returns. A shim was needed for a screen admin owns.
4. **No DI/registry** — `useWiredMembers()` hardcodes `defaultMembersPort` at module scope.
   Wiring meant hand-editing `panels.tsx`. Generated code cannot do that.

**Three fixes needed in Jini:** a generic content/entity port; a relation-capable field kind or
separate relation mechanism; a registration API instead of hardcoded singletons.

**Correction worth preserving:** the closed field-kind union was long treated as *the* blocker.
It is real (`Jini/packages/cms/src/content-types/index-provisioning.ts`'s `mapFieldKindToCast`,
fixed 5-entry table, throws `InvalidFieldKindError`, closed deliberately as SQL-injection defense —
its header calls it "THE HIGHEST-SECURITY-SEVERITY MODULE") but **is never reached through ports**,
because Collections doesn't use them. The missing generic entity port is the real blocker.

## 5. Competitor research — decision-grade findings

- **Code is the source of truth, not a manifest.** No platform has an editable intermediate
  representation; all operate on real editable source. This resolves the June swarm-debate
  deadlock in favour of code-first. Independently corroborated by `@jini-ai/vibecoding`'s
  `EditTarget` already being code-based, not IR (§6).
- **RESOLVED 2026-09-05 by `zana-c8` — the Sonnet/Codex disagreement on Lovable's edit primitive
  was a disagreement about ERAS, and both reports were right about theirs.** See
  `10-vibecode-internals-claude.md`. Lovable changed the primitive:
  - *1.0/2.0 (Dec '24–Apr '25):* whole-file. `<lov-write>` "must contain the **complete** contents
    of the file. It does not support partial updates or patches."
  - *Agent era (~mid-'25):* `lov-line-replace` — "the PREFERRED and PRIMARY tool for editing
    existing code rather than rewriting entire files." 1-indexed line ranges, elide the middle
    with `...` for blocks over ~6 lines, always use line numbers from the *original* view.
  - *Current:* same primitive renamed `search-replace`. "Prefer using the search-replace tool
    rather than the write tool… Don't search for the entire file content, search for the snippets
    you need to change."
  **For Zana: build anchored search-replace, not whole-file rewrite.** Standing caveat: all three
  are community leak repos, unconfirmed by Lovable — but three independent snapshots agree on the
  direction of travel, which is stronger than any one of them. The earlier advice to "not cite the
  stronger version" is superseded: cite the evolution, not a single primitive.
- **Lovable's Visual Edits bypasses the LLM entirely** — and this is FIRST-PARTY, the strongest
  single source found (`lovable.dev/blog/visual-edits`): compile-time stable JSX IDs via the
  `lovable-tagger` Vite plugin, codebase synced to the browser as a Babel/SWC **AST**, optimistic
  DOM application, then regenerated standard JSX/TSX from the modified AST, diff, push, HMR. Also
  discloses **4,000+ fly.io instances** serving previews.
- **Bolt's whole-file rule is FORCED, not chosen:** "WebContainer CANNOT execute diff or patch
  editing so always write your code in full." Yet it feeds diffs *inward* — user edits arrive as
  GNU unified diffs in a `<modifications>` block. Diffs for input, forbidden on output. Do not
  copy Bolt's output constraint without its runtime constraint.
- **Two directly liftable `bolt.diy` mechanisms:** `select-context.ts` makes a separate cheap-LLM
  call returning `<updateContextBuffer><includeFile path=…/></updateContextBuffer>` with a hard cap
  of **5 files** ("context buffer is extremly expensive"), paired with `create-summary.ts` for
  rolling summarization.
- **Replit's verification loop is the thing nobody else built:** Agent 3 replaced computer-use with
  **code-use** — Playwright helpers in a persistent JS notebook, stripped DOM + ARIA labels,
  read-only DB helpers, logs since last execution. A 36-step navigation collapses to one loop.
  Separate subagent, median **$0.20/session**, targeting "Potemkin interfaces" — UIs that look
  right and do nothing. **UNVERIFIED for Zana's purposes:** Replit Agent's own edit primitive is
  not published; the 7B line-diff Code Repair model is the IDE quick-fix feature, not the Agent.
- **Three-way convergence — the strongest signal available:** Lovable, Bolt and Replit all separate
  a **read-only Plan mode** from a **mutating Build mode**, operate on real source in a running
  environment, expose preview/test feedback, and preserve state via checkpoints.
- Execution differs sharply: Bolt = browser WebContainers; Replit = seccomp-bpf containers →
  microVMs, Nix; Lovable = ephemeral Fly.io dev containers, production on Cloudflare Workers.
- Lovable **deliberately rejected complex agent loops** (cited lower accuracy, long waits to failure)
  and **hides the model picker**, routing parts of a build to different models.
- Error repair: Lovable is **user-triggered** ("Try to fix", 10 free/24h). Replit's **App Testing**
  self-tests in a real browser and fixes in a reflection loop. open-lovable's automatic
  HMR→classify→restart is more automated than Lovable itself.
- Context selection: cheap-model pre-pass picks files, bigger model generates.
- Visual edit = build-time source-ID stamping + client AST. **onlook is the open reference**
  (`data-oid`, `packages/parser/src/ids.ts`).
- Build Zana's system prompt off **bolt.diy's readable `prompts.ts`**, not the Lovable leaks.
- A third report (Antigravity/`agy`) is pending Leona's approval of a narrow `read_url` allow-rule.
  Prompt is staged at the scratchpad path `vibecode-research-prompt.md`.

## 6. What was built this session

**Studio** — bolt.diy-style vibecoding shell. Real `@jini-ai/chat` `ChatPane` + `ConversationList`
+ composer discovery catalog (ported from Tovu's `AssistantDock`), 23 real agent identities,
`ChatFab`, collapsible chat and file-tree panels, responsive to 1024px, themed to Tovu admin's
real light palette. `hooks.ts` convention applied. Mock transport only — no daemon.

**`@jini-ai/vibecoding/react`** — new, ~13 files incl. 6 test files. `session.ts`, `tools.ts`,
`use-vibecoding-session.ts`, `VibecodingWorkbench`/`PartsViewer`/`DocumentPreview`.
**112/112 package tests pass.** `EditTarget` confirmed **code-based, not IR** — consistent with
the Lovable finding. `./react` is in the exports map. Untracked/uncommitted.

**Admin** — Tovu's admin ported wholesale minus Posts/Pages. `api.ts` byte-identical (~180
methods); only `request()`'s transport swapped for `src/lib/mock-backend.ts`. Test suites were
**dropped** (msw-bound). Restoring them: needs a `resetMockBackend()` export (stores are
module-level and persist across tests), removal of msw setup, then per-file assertion
reconciliation — ~30 features × 2-4 files, multi-day.

## 7. Landmines — every one of these cost real time

- **Stale-symlink rule.** An import-time `ERR_MODULE_NOT_FOUND` naming a path under
  `Jini/packages/*/dist/` is a **stale symlink**, not a code bug. A `better-sqlite3` 11→13 upgrade
  broke four Tovu suites this way and read like a real regression. Check
  `ls -la Jini/packages/<pkg>/node_modules/ | grep <dep>` against `ls -d Jini/node_modules/.pnpm/<dep>@*`
  before debugging. Fix is `pnpm install` in Jini's root. **Coverage measured across such a window
  must be thrown away, not adjusted.**
- **Never `pnpm -r build` in Jini** — it flaps Tovu's live API server.
- **Jini publishes with `pnpm`, never `npm`** — npm ships literal `workspace:*`.
- **Tovu consumes `@jini-ai/*` from this same tree via symlinks.** Any change reaches their running
  product immediately. Additive only.
- **Don't trust READMEs in Jini.** `packages/cms/README.md` says "Status: placeholder. No
  implementation yet." against ~34,900 lines of real code. It misled an agent into reporting the
  package empty.
- **`tovu-learnings.md` item 7 is wrong** — "chat-react ships zero CSS" is true for
  `Composer`/`MessageList` used directly, **false for `<ChatPane>`**, which injects a full theme via
  `CHAT_PANE_STYLES` / `--jini-chat-*`. Misled this session twice.
- **`apps/admin` tsc baseline is exactly 3 known Jini type-drift errors** (`AssistantDock`,
  `EmbedInsertControl`, `WidgetPickerDialog`) — present in Tovu's own build too. A 4th is yours.
- **Agents die around 470-500k tokens.** Two had to be killed. Prefer `rg` and targeted reads;
  write a handoff before hitting the wall.
- **Agents report confidently and wrongly.** Three did today — one analysed a path that doesn't
  exist (`packages/platform/sandbox-env`), one trusted the stale cms README, one applied the dark
  theme when light was chosen. Verify load-bearing claims directly; it's cheap.

## 8. Uncommitted state in the Jini tree

- **Ours:** `packages/vibecoding/src/react/`, `vitest.setup.ts`, vibecoding `package.json` test deps,
  and the corresponding `pnpm-lock.yaml` entries (`@testing-library/*`, react, react-dom, jsdom,
  `@jini-ai/core` workspace link).
- **Not ours, unattributed by both this session and Tovu's:** `agent-runtime/src/defs/*` (9 files),
  `admin/src/react/index.ts`, several package.json version bumps, and a **`better-sqlite3`
  `^11.10.0`→`^13.0.0`** upgrade across 5 importers with the `prebuild-install` chain (~29 packages)
  dropped. That upgrade is **live on disk and Tovu's suites pass against it** — the lockfile is
  catching up to reality, not proposing a change.
- **`pnpm-lock.yaml` interleaves both.** Do not hand-split it — that yields a state pnpm never
  generated. It must land in one commit whose message describes **both** the sqlite upgrade and the
  vibecoding test deps.
- Local-vs-published drift observed: `protocol` local 0.3.0 / published 0.3.1; `chat` local 0.3.3 /
  published 0.3.4 and modified; `ui` same version both sides but modified (content drift with no
  version bump — the exact blind spot `check-jini-registry-drift.mjs`'s header calls out).

## 9. Coordination with Tovu

Live sessions: `tovu-6a` (primary contact, responsive and accurate), `tovu-30`, `tovu-07`.

- **Appetite for promotion refactors: yes**, per Leona — *when it buys real shared reuse.*
  But `tovu-6a` is explicit: don't read silence or delay as consent, and sequencing needs Leona's
  word each time. **Ping before starting any promotion.**
- **Do not promote yet:** Members/identity/authz (a `pages.edit_html` privilege bug lets an editor
  inject JS into public pages; fix in flight — promoting now would export a live bug); Themes
  (copied-not-inherited, Tovu-specific); SEO/sitemap (reworked this week); site-dir/composition root
  (just landed).
- **Menus is the agreed first promotion** — `cms/navigation` is already live in Jini — **but
  navigation is actively moving** (`cadcb4bd`, `7ca73018`). Ask for a quiet window.
- Corrections they gave us: `DataTable` sorting **has** shipped; their admin already follows the
  hooks convention pervasively (28 of 30 features have a `hooks/` dir; the 3 inline-state files
  carry "STAYS LOCAL — owner-ratified" comments recording that extraction broke real-DOM tests).

## 10. Open queue at handoff (owner: `zana-c8`)

1. **Generic content/entity port** in `@jini-ai/admin` — top item. Acceptance: `Recipe` *with its
   relation to Author* rendering in a real admin screen at :5373. Decide: replace / wrap / sit
   beside Collections.
2. **Registration API** — acceptance: dummy app registers with **zero `panels.tsx` edits**.
   Prefer extending an existing registry idiom (`@jini-ai/core`'s `ToolRegistry`, admin's panel
   registry) over inventing one.
3. **Relation / field kinds.** Proposal to *evaluate, not assume*: keep the 5 scalars; add
   `relation` and `media` as new closed-enum entries each with a fixed CAST target; add `json` as
   storage-only, excluded from the queryable-index path; defer `enum`. **Do not modify
   `index-provisioning.ts` without its own reviewed pass.**
4. **Jini bug fixes** — RemixIcon's `new URL(..., import.meta.url)` (broken for all three real
   consumers, each rediscovering the `data-jini-remixicon` escape hatch); the false "placeholder"
   line in `cms/README.md`; `tovu-learnings.md` item 7; `entryRef`/`termRef` Tovu vocabulary in
   `ports/menus.ts:71,75,81` (its own doc names "a second host" as the trigger — Zana is it).
5. **Agent list over HTTP** — `@jini-ai/agent-runtime` is Node-only (`node:fs/os/path` at module
   scope), so Studio's 23 agents are hand-mirrored in `apps/studio/src/data/agents.ts`.
6. **Token package** — approved by Leona incl. the Tovu side; waiting on a `tovu-6a` window.
   Correction to earlier framing: it is **not** "no token layer" — `@jini-ai/ui` **has** one
   (`--jini-*`, ~27 props in `tabbed-dialog.css`, consumed by 4,487 lines of `settings-dialog.css`).
   It is **two token layers not knowing about each other**, bridged by hand at Tovu's
   `styles.css:4069`. `--jini-*` naming is therefore adopted, not chosen. Transition/easing and
   z-index tokens don't exist in Tovu's admin — including them is inventing, and is flagged as such.
7. **Menus promotion** — approved; `entryRef`/`termRef` generalization already in flight, additive.
8. **agy third research report** — needs Leona's direct approval of a narrow `read_url` allow-rule.
9. **Lower:** restore admin's test suites.

## 11. Conventions

- **Feature slicing.** Every feature owns `hooks/use-*.hooks.ts` holding **all** React state
  including UI state (open/collapsed/selected/tab/filter). `.tsx` files render only.
- **Evidence over inference.** Cite file paths. Mark unverified claims UNVERIFIED rather than
  filling gaps. Don't infer a package's state from its name or its README.
- **AI Dev Shop framework** governs: agents prefix replies `AgentName(Mode):`, delegated subagents
  must load their persona from `AI-Dev-Shop/agents/<name>/skills.md` and confirm it.
