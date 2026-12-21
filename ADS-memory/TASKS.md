# Jenzi — task list

Historical backlog. For current work, use the private lessons tracker (JPL); see CLAUDE.local.md.
The original working list was maintained by the Coordinator.

Ports: studio `:5273` · admin `:5373` · server `:5473`.

---

- [ ] Codex batch 12-15 (owner OK): Jenzi takes agents/models/BYOK providers from Jini (Hermes etc. in Local CLI), FileTree 0.7.23, land Savant PRs #5/#6 onto live branch, Check code real type check, old real fixes. Brief ADS-memory/codex-jobs/jenzi-jini-dynamic-1215.md; audit ADS-memory/.local-artifacts/hardcoded-audit-1215/findings.md.

## Now (2026-12-10): Web, Mobile or Both apps (branch `jenzi/backlog-1210`)
Spec: `ADS-memory/specs/web-mobile-both/spec.md`. The owner approved it on 2026-12-10. Claude builds each step, and Codex checks it.
- [ ] Slice 4: the chat loads all Expo plugin skills (waits on Jini 0.7.13 and the owner's OK to publish).
  - 2026-12-11 (Jini steward): redactValue shipped in 0.7.12; Jini is now at 0.7.15, published (core, protocol, agent-runtime, daemon, chat, agentic, agent-plugins, desktop-host, provider-plugins, plugin-catalog; the rest stay 0.7.12). No new publish needed. Still waiting on Jini: the Expo skills updated past SDK 55, the software-engineering-plugin 0.3.0 merge, and the Expo onboarding skill. Jenzi side: bump to 0.7.15 (a download, so ask the owner).
- [ ] Slice 5: Expo page with top tabs (Account, Development builds, Test builds, Store release, Updates, Notifications), Android first. Open: build in Expo's cloud or on this Mac.
  - Owner 2026-12-11 DECIDED: build in Expo's cloud first; when it hits a rate limit or quota, fall back to building on the Mac. Jini queued it for 0.7.17 in @jini-ai/agent-plugins (backlog e6da844): EAS by default; a local Mac build only on a recognised EAS refusal (rate limit, quota or queue cap); other failures are reported, not retried locally; the tool result says which path ran and why, so step 5 shows it. Depends on Jini feat/expo-onboarding-skill (dd4ea8596) merging.
- [ ] After slice 3 and the trace land (owner 2026-12-11): Codex or Savant tries the WEBSITE version of Jenzi (browser, not desktop, to spare the Mac) with the SQLite trace on, records what works and which calls are made, and we go from there.
- [ ] SQLite trace (owner priority 12-11): cloud Codex wiring Jini 0.7.16 trace on branch jenzi/sqlite-trace-1211: https://chatgpt.com/local/6b1c94b6-44a4-83e8-a514-9b5f8dcff1ab (brief ADS-memory/codex-jobs/cloud-sqlite-trace.md, Jini inputs in codex-jobs/inputs/). Includes traced CI runs (trace-<shard> artifacts). Next: merge with step 3 branch, then headless traced test runs and 5 Whys per failure.
- [ ] **PAUSED 12-17 (owner via jini-0d):** no new stress-test or swap runs, and no tool-description rewrites, until Jini ships the shared tool-description template, lint and findability test (the private Jini handoff material (see CLAUDE.local.md)). Swap round result: both swaps blocked on Jini J33-J35 (J33 pathContains fails open). Audit: Jenzi 6/10, see Jini stress-test-2026-12-17/jenzi.md.
- [ ] QUEUED after the bug job (owner via jini-e6 12-18; AI tests as Codex Cloud tasks after the fixes land under the owner's profile, go from jini-e6 only): suite-mode eval runner + cloud setup + task prompt (15-30 cases in one session, reset between cases). Brief ADS-memory/codex-jobs/evals-one-session-1218.md. Start only after tonight's bug jobs (app-bugs-1218, app-bugs-approvals-1218) and the remaining Jini swaps (local-access #159, raw spawn #158). No AI or stress test runs until the owner says. Cloud runs need an owner OK for a paid-model CI secret.
- [ ] QUEUED overnight 12-18 (owner via jini-e6): Codex jobs A (CI without Jini checkout, self-hosted Inter Tight, TASKS cleanup), B (api.ts router + chat-runs swaps, #35 recheck), C (adopt published Jini items), D (design canvas drag/zoom + Applied lines). Briefs ADS-memory/codex-jobs/overnight-*-1218.md; run one at a time after the suite job.
- [ ] HOLD 12-18: no structural or placement changes until the owner's three-model debate (Claude + Codex + Gemini Neon; all three must agree). Background removal, mask, outpaint and AI image/video come from Jini @jini-ai/integrations/media-providers. Do not build them in Jenzi.
- [ ] REAL-AI SUITE (owner 12-11: "make sure all the AI stuff is working"; GDate paused). Codex Cloud builds evals/ on jenzi/real-ai-evals-1211 (brief ADS-memory/codex-jobs/real-ai-evals-1211.md): 8 scenarios covering web React, phone Expo, both faces, edit, repair, guidance, model picker and chat-only. Then run on the Mac one file at a time when jini-5e says "jenzi go" and load < 40.
- [ ] BLOCKED ON JINI (12-11): Codex CLI 0.176.0 exits 1 before its first turn on Jenzi's repair launch path (engine-policy.ts launchOptions repair=true -> userSettings:false). Error: "unknown configuration field `features.skills` for -c/--config". Fix on Jini codex/codex-skills-key ships in the next patch. Jini's steward later offered a test-only shim, now staged at scratchpad/codex-shim/codex (not in the repo). Repair evals run with PATH=<shim dir>:$PATH. It proves only that Codex starts, not skill isolation. Drop it when Jini ships the patch.
- [ ] Real-AI tests (Jini 12-11): LOCAL on the Mac, headed, Codex engine under the owner's ChatGPT login; no CI secret. One test file at a time, pause if load > 40, max two apps at once (DoItForMe and Sanaa first; check with the Jini steward before starting), trace flag on so each failure prints its trace-run command. Owner said yes 12-11, real-AI tests only (regular tests stay CI-only). Needs a slot from the Jini steward (jini-5e).
- [ ] Queued (owner 2026-12-11): GDate as the real-app test case. /Users/la/Programming/All-GDate has GDate-test (newest of the live Expo app, bitbucket gdate.git, 2025-11-17), GDate-old (same repo, 2025-06) and GDate (a newer GitHub monorepo restart, 2026-06). DECIDED 12-11 (Sonnet comparison): test case = GDate-test (shipped v1.1.9, Expo 51, 136 commits, layer-first logic/state-management/ui-hooks/mobile, Supabase + Square, 304 test files; dirty tree: work on a copy or branch). GDate (2 commits, Expo 54, only a profile slice, hexagonal) is the reference for the target slice shape and Expo 54 baseline. Step 1: Savant reads the live app's code and plans an Orc-BASH refactor plus how Jenzi would import and run it (NEVER send api-keys.ts, *.jks, .env*, android_playstore.json or google-services files). Step 2: Jenzi itself does the refactor and UI work, and we log its shortcomings and how to fix them autonomously.
- 2026-12-11 handoff (Coordinator PID 54194 -> new Jenzi session). Files: ADS-memory/.local-artifacts/handoff-1211/ (Savant q1/q2 and answers).
  - [ ] Owner 12-11: finish the Expo restructure (step 3 onward) with Subquadratic Savant writing the changes; owner leans to Codex applying them in ONE batch (needs owner OK: ChatGPT allowance 48%, under the 50% floor). Step 3 parts build on each other: paste each earlier Savant diff into the next question.
  - [ ] Jini owner requests on held-back work and the Savant audit: record the Jenzi implementation SHAs in JPL.
  - [x] Owner decisions on Dec 14. Ledger is the starter default, Expo cloud comes first for builds, and the weekly 55% floor is soft.
  - [ ] Warn the owner: the first phone preview re-downloads the phone tools (now include Expo UI).
  - [ ] Restart the 5410 dev server once the old peer session (PID 1239) has ended. Never touch 5410-5419/9420 otherwise.
  - [ ] Adopt from Jini when the Jini steward confirms publication: typed error text with ids, tool-catalog cache, trace parentTrace, @jini-ai/ui browser tracing, plugin-skill alwaysLoaded; and the replayed agent plugins 0.3.0 (steward sends the npm version; then retire the replay pin recorded in JPL).
- 2026-12-11 evening (branch `jenzi/real-ai-evals-1211`): real-AI evals; Codex fixed bugs 0-3 and is doing gap-audit steps 1-2 (`codex-jobs/full-app-steps-1-2-1211.md`). Designs done, not built: app modules incl. /ai (`reports/plans/app-modules-design.md`), Google Play + App Store plugins (`reports/plans/app-store-plugins-design.md`), gap audit (`reports/plans/full-app-gap-audit.md`).
  - [x] Owner 12-11: Savant designs the eleven modules and four starter capabilities. Gemini 4 Neon (High) and an independent subagent review the designs before Savant writes approved code through OpenCode. The eleven-module design and both reviews are complete. The first approved slice is notifications. See `reports/plans/app-modules-savant-implementation-design.md` and `reports/plans/app-modules-notifications-slice-1.md`.
  - [ ] Savant implementation running for the first Jini slice on `feat/rn-app-modules-notifications`. Deliver a synthetic inbox and preferences with the React Native view, packed-install checks, and Metro CI. Jenzi's module installer follows as a separate slice.
  - [ ] Owner 12-11 TODO (later, low priority): add **Desktop** as a third face next to Web and Phone (UI pattern + Preview + build). Owner notes their desktop apps are complex; design first (likely wrap the web face in Tauri/Electron vs React Native macOS/Windows).
  - [x] Owner 12-11 DECIDED: phone builds run in **Expo's cloud (EAS Build) first**; fall back to the Mac only when the cloud can't do it.
  - [x] Owner 12-11 DECIDED: web publishing to Cloudflare **pages.dev** is ON (off hold), and store-plugin step 1 (fake stores) is ON. Subquadratic Savant plans both first (free until Sun 12-13 night), Codex judges the plan, then build. Move jobs to Savant while it is free.
  - [x] Owner 12-11 DECIDED: pages.dev v1 defaults OK: owner's own Cloudflare account, automatic name shown on the card, no take-offline yet, linked Both waits for a hosted backend. Plans: `reports/plans/pages-dev-publish-plan.md` (Savant rev 2), store step 1 `reports/plans/store-plugins-step1-plan.md` (rev 2), judgment `savant-plans-judgment.md`.

---

## Session 2026-12-04: visible shell (branch `jenzi/visible-shell`)

New `apps/shell` (Tovu-style, on Jini 0.7.5): `pnpm desktop` / `pnpm browser` (:5410). Codex builds, and the Coordinator verifies with real engines outside Codex's sandbox. Briefs and reports are in `ADS-memory/.local-artifacts/codex-jobs/`.

- Small follow-ups: the dock starts closed after reload; Escape after picking a runtime closes the whole dock; Codex shows a "Check Messages" tool returning 404 (source unknown, not Jenzi's server); Codex React turn took 2m11s.
- Next (from verify-1): agent cwd falls back inside the repo when a data override points there; Workspace Read can trigger a compile/Expo install and is marked read-only, and one busy flag blocks parallel reads; Run build/Refresh don't use the named typed actions; tell users the attachment limits at attach time; Expo export cache has no global budget (~/.jenzi is 734 MB); reuse `@jini-ai/core/text` for ANSI stripping; review `@jini-ai/vibecoding/react` workbench before extending the editor/diff.
- Next (from verify-2): Expo eviction can delete an open pop-out's export (pin active and last-good exports, then publish and evict under one lock); the shared Expo lock is held for 90 s installs and 55 s exports (split the install from publishing); Read vs Code disagree on invalid UTF-8; Claude with no model chosen fails (`opus[1m]` default can't be resolved).
- **Real slowness:** about 48–56 s of every Codex turn is spent between process spawn and the MCP initialize response. Resume doesn't change that. ROOT CAUSE: Codex rebuilds its SQLite session index over the linked 4.8 GiB ~/.codex/sessions every turn (about 46 s). Fix: Jenzi-owned session store via Jini linkSessionStore (brief jenzi-codex-session-store.md, runs after jenzi-unlock). Later: Jini should give Codex a stable private index; warm app-server option.
- Next (from verify-3): Expo write can commit source and then fail activation (return saved-but-preview-pending); make publication recoverable; reconcile lookup with lease across processes; move a read-only snapshot API into Jini.
- Later: lift the sessionRef store and resume-or-fallback policy into Jini once (agreed with OM; tovu-96 fixing Tovu).
- Next (from verify-4): a native write can be overwritten by materialization (no shared lock), and concurrent turns can mix diffs, so use Jini revision/write machinery; rollout alias folders pile up (Jini/Codex should own stable paths and pruning); the user-wide agy `jenzi` MCP entry embeds one profile's receipt dir (make it profile-neutral); warm Codex app-server for ~1 s replies (ideally in Jini).
- **Jini bug (report to Jini):** `mcp__jini__check_messages` returns 404. Jini 0.7.5 advertises the message-relay tool, but `@jini-ai/daemon/dist/host/bridge.js` doesn't mount `messageRelayRoutes`. Fix in Jini's assistant host, not Jenzi.
- **Needs Leona:** sign in to Higgsfield (`/mcp` → higgsfield). Then generate the logo: J whose hook becomes a hammer, hard hat askew off the left. Leona sees it first.
- Next, after the logo is approved: use it as the Mac dock icon (replacing Electron's atom) and as the sidebar brand mark next to "Jenzi" (replacing the `</>` tile).
- Next: restructure per the Tovu/OM debate (features/ packages, apps/agent, tool-first, CI gates); a `react-engineering` Jini plugin with a public Orc-BASH write-up; the theme system (Classic + Glass + a dark "Obsidian" theme from Leona's reference images).

---

## Session `zana-10` — 2026-09-05 night

Picked up the handoff below. What changed since it was written:

- `1cc5239` **Tovu-Runner's nav ported** — pill toolbar, trapezoid tabs. Tab order is now
  `All` → `New Website` → opened sites; the first two are permanent. **Leona says the New Website
  behaviour is wrong; awaiting her description of what it should do.**

Corrections to the handoff below:

- **`pnpm dev` / `pnpm start` in `apps/desktop` cannot work alone.** Unpackaged, `main.ts` requires a
  Vite dev server on `:5573` that no script starts. Undocumented, still unfixed.
- **`reports/20` never read Tovu-Runner's renderer**, only its registry — so the UI prior art was
  never captured. Read directly from `Tovu-Runner/src/renderer/App.tsx` this session: two views
  (`View admin`/`View site`), `<webview>` not `<iframe>`, hidden-not-unmounted on tab switch, and a
  single guest whose `src` is swapped rather than one guest per view.

**Gap 5 is fixed by polling, not by change events.** `/api/sandbox/*` exposes only
`state`/`boot`/`files`/`file`/`exec`; the daemon's `onFileChange` watcher is not routed. The tree now
polls `GET /api/sandbox/files` every 4s while booted. Real push events still need a server route —
that remains open work, not done.

**A created site serves nothing.** Verified: a running project answers `401 API_TOKEN_REQUIRED` on
all three of `/`, `/admin`, `/studio`, and the `<webview>` renders that JSON under Chromium's
"Pretty-print" checkbox. Two causes: the URLs carry no bearer token, and nothing ever provisions a
starter app into a new project's sandbox — the coffee shop only has content because Studio's agent
generated it. `apps/server` may not mount admin or studio at all yet.

**The New Website tab was built wrong.** It opens the existing modal; Leona wants the tab body itself
to be the create form, and the user to land in the new project afterwards. `create-flow` is on it.

### Gap status after this session

| Gap | State | Commit |
|---|---|---|
| 1 — Tailwind colours invisible, agent reports success anyway | **in flight** (`tailwind-lie`) | — |
| 5 — file tree never auto-refreshes (poll, not events) | **done, partially** | `6f6833c` |

Gap 5 is only half closed: the tree polls every 4s because no `/api/sandbox/*` route streams the
daemon's `onFileChange` watcher. A real change-event route is still open work.

**New, from Leona this session:** project cards need a three-dot kebab menu with **Edit** and
**Delete**; Delete opens a modal that requires typing the site's exact name and states plainly that
it is unrecoverable. Tovu-Runner already has this — `ProjectGrid.tsx` (`CardConfirmOverlay`),
`App.hooks.ts` (`useDeleteConfirmation`), `App.tsx:305`/`:356` (the dropdown pattern). `remove` is
already wired end to end in Zana (`project-contracts.ts:68`, `preload.ts:29`); **there is no rename
verb**, so Edit is either built full-stack or left out — never shipped as a dead control.
`delete-flow` is on it.

**Standing instruction, repeatedly needed:** the prior art is in Tovu-Runner. Go read it before
building. Leona has had to say this twice.

Still untouched: the `__tests__/` rename (fix the root glob, move them back) — deferred only
because it collides with agents running tests.

---

## Session handoff — 2026-09-05 evening

Written for the session that picks this up. Status is what is TRUE, not what was intended.

### Decided this session (do not re-litigate)

- **One process per site.** Each site is a project on its own port, Tovu-Runner's shape.
- **One site = one app.** No `apps/<appId>/` nesting.
- **Sites are CUSTOMER code** — vibe-coded apps customers build. Zana gitignores `sites/*`; each
  site app carries its own git repo. Nothing of theirs enters Zana's history.
- **One admin shell**, not one per site. The admin is product code and holds no per-site state.
- **Per-site SQLite via `better-sqlite3`**, behind a storage PORT so Supabase can land later.
- **Customers extend the admin with descriptors, not code.** A description cannot execute, so an
  untrusted one is safe. Code-based admin extensions are unsafe even after isolation, because such
  an extension exists to reach operator data and the channel back carries the authority.
- **The desktop app becomes a project supervisor**, replacing the single-window shell: projects
  grid, tabs, and a per-project `View admin · View site · View studio` switcher. Tovu-Runner is
  the model and is already mined (`reports/20-...`).

### In flight when this session ended

Two agents, on a frozen `window.zana.projects.*` contract:

### The end-to-end run: it works, and here is what is still wrong

A real coffee shop ("Half Six") was built through the UI and rendered in Preview. `d543fb8` is
verified three ways, including `lsof` on the live agent process mid-run. Six gaps, worst first:

1. **BROKEN — custom Tailwind colours are silently invisible.** The agent defines a palette in
   `tailwind.config.js`, uses it ~30 times, and *zero* of those classes reach the compiled CSS.
   Independently confirmed by curling the live dev server's CSS. **The agent then reports success
   after its own visual check** — it checks a throwaway server, not the long-lived one Preview
   embeds, which never recompiles after a Tailwind config change. This is the worst class of bug
   here: the product lies to the user. **Fix this first.**
5. **MISSING — the file tree never auto-refreshes**, even after a run completes.

Also: the spawned coding agent reached the shared Playwright browser and left `.playwright-mcp/`
and stray PNGs inside the customer's project directory. Decide whether it should have browser
tools at all.

### Still open, needing Leona

- Rotating composer placeholders (`placeholders={[...]}`) is a **Jini** change — `ChatPane` takes
  `placeholder?: string` today. Jini's repo is not ours to commit into.
- Jini's admin sidebar injects a nav entry's icon via `dangerouslySetInnerHTML`
  (`Jini/packages/admin/src/react/components/Sidebar.tsx:132`). Fix before any descriptor work.
- The admin talks to NOTHING — every `api.*` method routes into a mock and there is no proxy. The
  smallest real step is one read-only `GET /api/sites` slice, which forces the browser-token
  question into the open.

### Operational notes

- Ports: studio `:5273` · admin `:5373` · server `:5473` · Tovu-Runner `:5174`.
- A desktop shell that STARTED the daemon stops it on quit; one that merely attached does not.
- `apps/admin` carries an accepted baseline of exactly 3 typecheck errors. Do not fix, do not let it rise.
- macOS has no `timeout`. **Never** `npm install` inside `apps/admin` or `apps/studio`.
- `git add -A` bit twice this session, sweeping other agents' in-flight work into unrelated
  commits. Stage explicit paths and check `git diff --cached` before committing.

---

## Needs Leona

| # | Item | Note |
|---|---|---|
| L1 | **Tovu: four visual diffs** | `--fg-1` 24→16%, `--fg-3` 34→53% (only contrast *reduction*), `--radius-md` 8→11px, `--jini-*` warm→cool. Must be stated **in the `tovu-07` / `tovu-30` sessions** — they correctly won't act on approval relayed through me |
| L2 | **Tovu: "System" appearance on a dark OS** | Settings panel used to go dark inside a light admin. Now stays light — consistent, but removes the only dark UI "System" could produce |
| L3 | **Tovu: `AppearanceTheme` widening** | Real dark-mode fix spans two repos. Steps 1–2 must land together or Tovu's Settings control regresses |
| L4 | **RemixIcon default-flip** | Recommendation: **don't**. `11-remixicon-default-flip-proposal.md` |
| L5 | **Copyright holder** | LICENSE/NOTICE say "Leona Burime", matching Jini's NOTICE. Change to an entity? |

---

## In flight

- [x] **Wave 1, Codex (2026-12-07).** (audit 2026-12-08: all three shell fixes landed; Agent chat row removed) Every brief carries the REUSE RULE (Tovu first, then Jini).
- **Wave 2, Codex builds (2026-12-07).** All six plans are approved with cuts; see the review at the bottom of each in reports/plans/.
  - Running locally:
    - observability: DONE 2026-12-07 (round 2). Every case is green except native (held). The screen now matches Tovu. Polish-1 (running) is styling the crash fallback and the BYOK Disconnect alignment.
    - app-backend: DONE 2026-12-07 (partly). Separate private store per app, owner sign-in, typed records that survive a restart, and publish with approval are all green. The screens match Tovu. Report: reports/jenzi-build-app-backend-report.md.
      - BLOCKED: members, which needs an owner-added password member with no mail. No reusable Tovu or Jini 0.7.8 path was found, so I asked tovu-04. If there's none, it becomes a Jini ask. Step 5's member-visibility check stays red until then.
    - ship: PARTLY DONE 2026-12-07.
      - Step 3 (push) is BLOCKED: no published 0.7.8 source-only upload port. uploadBackupPlan wants CMS scopes.
      - Step 4 (Pages publish) is BLOCKED: the published Pages target force-pushes.
      - Step 4 is a Jini ask (below).
      - Step 5 (live run) is still held for the owner's repos and PAT.
      - Report: reports/jenzi-build-ship-report.md.
    - polish-2: DONE 2026-12-07. Five of six items are green:
      BYOK first model is still OPEN. Tovu's own screen leaves it blank on cold start, and I asked tovu-04 which behaviour to copy. Report: reports/jenzi-polish-2-report.md.
    - Skills round A: DONE 2026-12-07. All 10 named cases are green and the screens match Tovu. The full shell typecheck is still red on unrelated shared-tree items: provider schema types, observability readHeaders, app-backend deps, terminal/voice types. Fix that in one cleanup pass after the current jobs finish.
    - MCP round B (Integrations, plan steps 5–7 and 9, no sign-in): DONE 2026-12-07. All 15 checks are green: add, probe, grant, off, delete; chat approvals; Claude, Codex and Antigravity calls; parity. The screens match Tovu. Report: reports/jenzi-build-mcp-b-report.md. Round C (OAuth) is held.
      - Polish backlog: the Tools button sits outside the server row card; Tovu puts it inside the row.
      - Asked tovu-04: plain HTTP to a non-loopback anonymous server (0.7.8 forces HTTPS), and whether access may use a verified listing before the first grant.
    - Polish backlog:
  - Queued, one after another in the same tree:
  - **Held for the owner:**
    - xterm.js for Terminal;
    - MCP OAuth (round C needs an in-app desktop sign-in window, a Jini desktop-host piece);
    - browser↔server incident ID (a Jini ask).
  - **Jini asks** (tovu-04 confirmed 2026-12-07; the owner files them):
    - MCP federation: refreshConnection returns null for a removed or disabled source, so runtime.ts never drops its report. Logged in Tovu open-bugs as 0854905ea2. Paths: packages/mcp/src/federation/{frozen-grants,runtime}.ts.
    - Pages: add an option to the github-pages target (packages/agent-plugins/github-pages/targets/github-pages.mjs:217-243), e.g. `{ requireExistingBranch: true, fastForwardOnly: true }`. It must not create the ref and must send force:false. A non-fast-forward 422 should give a plain "gh-pages moved since this publish started — retry" error. Jenzi's Ship plan cuts force-push and branch creation.
    - BYOK: move "fill the first live model while empty" into the shared Jini BYOK UI (packages/ui/src/features/execution/rules.ts presetCredentials), so Tovu gets it too.
    - Members: an owner-set ACTIVE member with a password, with no inbox proof and no member session. createMember always creates a pending member (packages/user-management/src/members/member-sign-in.ts). This blocks app-backend members.
  - **polish-3: DONE 2026-12-07.** BYOK now fills the first live model only while the field is empty, with a neutral hint, and never overwrites an owner pick. Integrations clears the stale diagnostics row and restart notice when a server is switched off (a filter over Jini bug 0854905ea2). Report: reports/jenzi-polish-3-report.md. Open: the older explicit-picker BYOK test's fixture changed, but that test wasn't re-run. Re-run it in the next Codex verify job.
  - **Security note for app-backend members:** cookies are not port-scoped, so separate localhost ports don't isolate apps. Today the owner cookie is named per app, httpOnly, sameSite strict, path /api. Before members or a generated-app data endpoint ship, isolate generated app JS from the shell's /api origin: use a distinct hostname per app (<app>.localhost) or a separate Electron session partition per app window. Tovu has no reference for this.

---

## Next

- [ ] **Make Jenzi all pnpm** *(approved)*. Blocked only on the tree being quiet. Requires the `link:` protocol, not plain deps: **`@jini-ai/server` and `@jini-ai/vibecoding` are not published to npm**, so a registry install cannot resolve. Delete `apps/{admin,studio}/package-lock.json`, align the `pnpm@9.0.0` pin with the installed 10.33.2, one root install
- [ ] **Gemini re-run** — a report was produced without working web search; re-run and see whether that's still broken. *Which report is not yet identified — ask Leona*
- [ ] **App registry — preview persistence.** The port is `boot()` and nothing else: no id, no lookup. Files now survive a restart (fixed `projectName`); the running app still does not. Design input landed in `reports/20-tovu-runner-app-registry-prior-art.md`, which forces two corrections: prior art exists in **both** Tovu-Runner (the policy — argv-proof gating, four-outcome reconcile) **and** `@jini-ai/sidecar` (the primitives, already a Jenzi dep), so §7.2's "no prior art" is wrong on both halves. And **Jenzi cannot make the argv identity proof today** — the port travels via `env.PORT` and the app id is the child's cwd, neither of which appears in `ps -o command=`. Two fixes and a recommendation in §6.4 2026-12-08: linked Web+Expo pairs now restore after restart (see git log). React last-shown frame restores too (cut 2). Standalone Expo restore cut on purpose: its pane is phone-only, so there is no shown web view to restore.

---

## Product

- [~] **Stage 5b** — N apps, keyed, surviving a restart (linked pairs + React restore after restart, 2026-12-08)
- [ ] **Stage 6** — deploy

---

## Debt

- [ ] **`@jini-ai/tokens` branch coverage** — 96.66% against a 98% gate. Five defensive branches in `contract.ts` (116, 150, 163, 166, 450) in a hand-rolled CSS tokenizer. Needs two targeted tests or an accepted-risk note. *The old 100/97.53/100/100 figure is void — measured at load 613*
- [ ] **Jini lockfile fix is uncommitted** in the Jini repo (6-line `packages/tokens` entry, verified `--frozen-lockfile` passes). Jini's git is not mine to commit
- [ ] **vitest version split** — root pins `^2.1.0`, `apps/admin` pins `^5.0.0`
- [ ] **E2B driver has never been executed.** No credentials existed when written; no unit test of its own; `listFiles` path assumption flagged inferred-not-confirmed. "Isolation costs one adapter" is really one adapter **plus an integration pass**
- [ ] **Jini's Vite/React template** can't be imported (barrel pulls `@e2b/code-interpreter`) and sets `hmr: false`, failing Stage 5a's own acceptance if copied
- [ ] **Restore admin's dropped test suites** — ~30 features, multi-day
- [ ] **Dead chat CSS in `apps/studio/src/styles/app.css`.** A whole cluster survives from the mocked
  chat UI that `<ChatPane>` replaced: `.cmd-block`, `.jump-pill`, `.response-bar`, `.composer`,
  `.model-row`, `.select`, `.key-row`, `.key-ok`, `.key-link`, `.composer-input`, `.composer-tools`,
  `.tool-btn`, `.send-btn` and neighbours. Confirmed dead two ways — zero `className` references in
  `apps/studio/src`, and Jini's real `<ChatPane>` emits `jini-`-prefixed classes (`jini-composer`,
  `jini-composer-attach`, …) which these bare selectors cannot match. **Bigger than the "three dead
  rules" it was first reported as**, and there is no styling test coverage in this app, so it wants a
  careful pass that checks each selector against the live DOM rather than a bulk delete.

---

## Latent hazards — read before touching these

- **`npm install` inside `apps/admin` or `apps/studio` replaces the Jini symlinks with registry copies.** Happened once today, caught and repaired. This is why the pnpm consolidation matters
- **The `ext` renderer fallback.** `toAgentEvent` forwards model-controlled payloads into the ext registry keyed by `payload.type`. Renders nothing today, but `McpUiSurfaceCard`/`A2uiSurfaceCard` are iframe-hosting renderers registerable against exactly those names — one call away from model-controlled markup inside the allow-listed origin
- **Origin allow-list is deliberately narrow** (`http://localhost:5273,http://127.0.0.1:5273`). `JINI_WEB_PORT` looks purpose-built and is wider — it admits **https** as well as http. Widening is a security decision
- **Never trust a README or comment over source here.** Seven false comments found in one day, four of which misled a session into a wrong conclusion
- **A handoff's "unfinished" can mean "finished after I stopped listening."** Subagent writes land in the filesystem, not the parent's transcript
- **Machine cap: ~3 test-running agents across ALL sessions.** Test load is invisible from the coordinator's seat. This box hit load 721 today

---

## Software-engineering plugin (2026-12-05)
- [x] ai-dev-shop-6e: spec check, reuse check, repeatable export script (Expo + React sub-skills, routing, Orc-BASH slot, sources.json, option (a) team-only markers) → Jini `packages/agent-plugins/software-engineering` on a branch. No npm publish without the owner. (audit 2026-12-08: done)

## From the AI Dev Shop handover (2026-12-05)
- [ ] Shared-core Orc-BASH skill (core behind injected ports + React web UI + Expo UI), shipped via AI Dev Shop's export_plugin.py. Not started.
- [ ] Owner: commit AI-Dev-Shop's plugin work (don't commit its whole tree; unrelated edits are mixed in). Exporter code not yet reviewed line by line.
- Saved export, evidence and brief: ADS-memory/.local-artifacts/codex-jobs/jini-se-plugin/

## Owner decisions (2026-12-05)
- HANDOFF RULE: Claude subagents Sonnet only, never Opus or forks, through 2026-12-07. Include this in every handoff, and tell the successor to pass it on.
- Jenzi agents ask before download, publish, send, spend or delete (goes in the "how Jenzi works" plugin). No access removed.

## Observability + error boundary in agent-built apps (owner, 2026-12-05)
- Reference (PRIVATE, never copy wording to public repos): Tovu docs/ai-app-template.md section 1c (pointer from tovu-93).
- Also include in the vibe-coding plan before approval.

## Build started (owner, 2026-12-05)
- [ ] Codex jenzi-build-demo: Expo render proof, linked web+Expo demo, dark-glass default + swappable looks.
- [ ] Then: self-fixing errors, undo, data/logins, download/GitHub/publish. 2026-12-08: preview "Fix it" bounded repair SHIPPED (see git log; report reports/jenzi-preview-repair-build-report.md). Expo repair SHIPPED 2026-12-08 too. Left: data/logins, publish (both wait on Jini 0.7.9).

## Screen-layout canvas (owner, 2026-12-06) - NOW HIGH PRIORITY, in a new "Design" nav section
- Decided 2026-12-06: agent writes real screens (no code converter; owner trusts the agent for flexibility). Excalidraw download approved. Dummy-app run (codex-jobs/jenzi-dummy-apps-report.md): previews lose saved data on reload; dock kills builds at 3 min; React forms silently do nothing in the sandbox; title edit breaks paired build; skills not always delivered; agent asks for a Chrome tab when it shouldn't; engine choice leaks across workspaces; tiny phone inputs; no path to real database/login/deploy. Fix job jenzi-fix-dummy-gaps queued (1,2,4,8,9) after Job 1. Owner's phone QR uses 5418/5419: scratch jobs avoid 5410-5419. Approved plan: codex-jobs/jenzi-plan-gaps-design-approved.md (Job 1 agent actions running; Job 2 undo+packages; Job 3 Design). Queued: remove phone-sized Expo web pane and the React Native sidebar page (owner: "that's just mobile size").
- Reuse Jini `@jini-ai/ui/sketch-editor` (Excalidraw-based). Reference (read-only): DoItForMe apps/desktop/src/renderer/pages/design/ (BoardCanvas, ScreenFrame, screen-store) and main/design/{tools,export}.ts. App-only code there: reimplement for Jenzi, don't copy private files (DIFM development/jini-playbook-*).
- Idea: screens as frames beside the code, agent places/edits screens, export screens as React/Expo components feeding the linked app.

## Tomorrow morning (owner asleep, 2026-12-06): screen canvas, copied from DoItForMe, via Codex
- [ ] Also waiting on owner: iPhone or Android (phone QR; iPhone needs Expo account sign-in), "publish to npm", "push Jini" (observability skill).
- DIFM answers (2026-12-06): image to screen already works with no special command (agent looks at the image, writes HTML/JSX via design.screen.add/update, then design.screen.capture to compare and iterate; evidence DIFM development/design-recreate-2026-12-02.md; rules main/design/guidance.ts; photos via design.image.place). Copy these lessons: store content_height per frame (phone 2600, tablet 3600, desktop 6000 clamps); window-scoped open events; optional update fields = keep stored value, not undefined; capture skips <base>. Missing there (add in Jenzi): inspect panel, design tokens from an image, pixel-diff, undo for AI edits, version history, reorder/rename by AI, component/prototype links. Also read DIFM development/jini-requests-design-canvas.md and ai-agents-design.md.
- DIFM Figma comparison done (2026-12-06): report at /Users/la/Programming/DoItForMe/development/design-canvas-vs-figma-2026-12-06.md (read-only, has licenses/open-source). Recommended top 5 for the canvas: (1) checkpoints + undo for AI turns, (2) clickable flows (hotspots, start screen, back, overlays), (3) responsive inspector with stable element IDs + targeted edits, (4) linked components + named tokens, (5) full-page markup review + PNG/PDF export. Defer: canvas replacement, plugin marketplace, vector editing, multiplayer. Every new control needs a registry command + read context (iron rule).

## BUG (2026-12-06): agents cannot see or drive the Jenzi desktop window
- `pnpm desktop` opens no automation (CDP) port, and the tool API only answers Jenzi's own window, so an agent can't screenshot, click or check the owner's window (had to fall back to Chrome via AINSEP). Fix in progress: Codex job jenzi-cdp-port (CDP on 127.0.0.1:9420 by default, test first). After it lands: restart the owner's window with it (ask first), then tell Tovu (owner-approved) so the AI app template covers it.
- DECIDED (owner, 2026-12-06): plain loopback CDP port for now. LATER, security: any local program can drive a signed-in Jenzi window through it; consider a per-launch secret token (Tovu raised it, logged in its template 9a).
- Started 2026-12-06: Codex jenzi-tool-gaps (agent tries ~10 real tasks, logs gaps) and jenzi-ainsep (AINSEP companion for in-app agents + opt-in AINSEP Chrome test lane).
- LATER: app-to-app talk (Jenzi <-> Open Marketing / DoItForMe). Each app already has an MCP server; wire Jini's @jini-ai/mcp/federation so one app's agent can call another's tools (ask-first rules carry over).
- Tool-gap report (2026-12-06, codex-jobs/jenzi-tool-gaps-report.md). Fixed: stale build error after repair. Open, ranked: (1) fixed preview ports block a 2nd instance [Codex jenzi-ports running]; (2) linked board backend can't take new fields; (3) no way to add a package Preview can use; (4) agent can't read the live preview's errors; (5) no undo/restore; (6) phone QR not an agent tool; (7) theme switch not an agent tool; (8) agent can't list/open apps. Live chat pass with real model turns still to run after (1).
- Gap guard input: Open Marketing's approach (codex-jobs/om-tool-gap-answer.md): route/tool parity registry with typed exemptions, CI gate, slice gate, capability map, AI tests graded on saved state.

## Owner asks, running list (2026-12-06; keep updated, owner asked for an internal list)
- [ ] Antigravity: card + scripted turn-1 tool call pass (caeb197); live subscription turn waits on owner approving the card (writes ~/.gemini)
- [x] Owner chose Ledger for the Linked web starter. Keep Original, Console and Pinboard selectable.
- [x] Agent actions (Job 1) a49b52f. Cross-check: fix job jenzi-fix-job1-findings queued (token in error text, wrong-window errors, rejected write shows last success, Start not in parity map, port-tied test). Findings 1-2 (native agent can start share / read phone token) accepted: agents have full access by owner policy.
- [ ] Live chat tool-gap pass with real models (subscriptions only)
- [ ] Open Marketing: Google Calendar plugin, nav split, Playground indent (handed to OM, waiting on owner there)
- [ ] Owner to decide: iPhone or Android for phone preview; publish @jini-ai/agent-plugins to npm; push Jini 60f23252c; restart window to get CDP 9420
- [ ] Later: app-to-app MCP federation, CDP token security, real database/login/deploy path, logo

## Owner decisions + work (2026-12-06 afternoon)
- [x] DECIDED: restructure Jenzi like Open Marketing: every feature its own package, apps only wire them, features never import each other (amends ADR-0001). Plan: Codex `jenzi-plan-feature-packages` (read-only). Keep Jini-bound files in place. (audit 2026-12-08: done)
- [x] Add-ons (Plugins, Agent Plugins, Skills, Integrations/MCP) from Jini. Gap report: Codex `jenzi-plan-addons` (read-only); send any gap to tovu/Jini. (audit 2026-12-08: done)
- Rollout (owner final, 2026-12-06): themes ARE a plug-and-play Jini package in **0.7.8** (owner: fine to wait longer), named **@jini-ai/theming** (structure and machinery only). Bundled themes ship separately, e.g. @jini-ai/theme-glide. It covers the contract plus validator plus whole-package upload, a non-inline AdminShell theme mode, the Jini default underneath, bundled default themes (Glide, Mono, Classic), an Appearance component plus tools, and a one-line default per app. Jenzi is the reference. The final contract was sent to tovu-93 at 6bba912. OM and DIFM were told to pick it up later. Send the final contract after round 2. OM has its own AppearancePicker (custom Shell, not AdminShell) and waits. DoItForMe was told to wait.
- Two layers (owner, 2026-12-06): Jenzi is the workshop; each app is "a little Tovu" with a React web app and/or an Expo app and its own admin plus data. Web and phone share one admin. Phone-only, web-only and no-admin apps must also work. The nav idea is two sidebar tabs: Jenzi (workshop) | <app> (that app's designs, database, people, CMS, ops). Plan DONE: codex-jobs/jenzi-plan-app-admin-report.md. It recommends two tabs plus an app switcher with Local/Staging/Live, Admin on by default with an explicit no-Admin starter, SQLite locally and one Postgres/Supabase adapter, Jini auth on both, and a two-app isolation pilot first. Owner decisions are pending (see the report's last table). Jini P0 asks were sent to tovu-93 for planning. The two-tab nav goes to the Opus design agent after the 6bba912 verify.
- CMS in Jenzi-built apps (pages, media, forms; data-embed-config islands plus render.ts): Plan DONE: codex-jobs/jenzi-plan-cms-report.md. Hybrid: React-owned blocks on app screens plus CMS pages at /content/:slug; the legacy marker bridge is optional; Expo is native and uses the same data. The web pilot is 10-16 days and Expo 4-7 more. Embed/marker rendering is already in Jini: packages/cms/src/widgets/{html,markers} (resolve-html-page-embeds.ts, server-fragment.ts, embed-service.ts). Tovu keeps only the static theme renderer (apps/website/src/server/inbound/public-http/routes/site/pages/template-render.ts, features/theme/render-contract.ts), which the plan leaves out. No render.ts path needed. Owner 2026-12-06: CMS waits; People/Users rows as Soon are fine.
- Font: owner said "best guess, thinner than ours", so the default is Inter Tight. Glide theme with lime accent, light and dark. If it works, roll the same theme system out to Tovu, DoItForMe and Open Marketing (ask each session; ideally via Jini themes so all four share it).
- Checks run in Codex Cloud only (owner 2026-12-06: no local tests, tsc, dev servers or screenshots). Env "Jenzi" was created and published 2026-12-06 (Jini pinned to 7e278ef3f). Send jobs via the chatgpt.com composer because the CLI can't see the env. Briefs are in ADS-memory/codex-jobs/.
- Owner 2026-12-06: app tab gains an App admin group (People, Content, Database, App settings) as "Soon" rows opening being-built pages (owner chose rows now, build later); "Phone preview" renamed "Expo preview"; tab icons centred. Chosen language tile now uses the accent (settings.css + settings-language test). Latest branch push carries all of it, with e2e updates in two-tab-nav.test.mjs. The running cloud job verified the earlier 134f162: rerun two-tab-nav and settings-language on the latest push before merging.

- Owner decision 2026-12-06: **iPhone first** for phone apps (Expo device preview, guidance, store release). Android stays supported, second.
- Plugin split is now 7 (owner-approved 2026-12-06): software-engineering 0.4.0 (core), react, expo-rn (standalone, iPhone first), design-taste (opt-in), database, operations, ai-engineering. When ai-dev-shop-6e sends commits and digests, swap Jenzi's 0.3.0 pin in agent-guidance.ts for all of them at once. Rules: core/database/operations/ai-engineering always on, react for web apps, expo-rn for phone apps, design-taste only on request. Keep 0.3.0 until then.
  - 2026-12-07, ai-dev-shop-6e: all 7 are built and pass their tests (software-engineering 0.4.0; the rest at 0.1.0). Still to come: the toolkit commit, the rebuild, the Jini commit, and git-archive digests. ai-dev-shop-6e will send the branch, commit, name, version, path, digest and mcp flag for each.
  - **Jenzi pin-switch job, when they land:**
    - move the 0.3.0 pin to 0.4.0. This also fixes the failing engineering-guidance Expo pin case.
    - enable react, expo-rn, database, operations and ai-engineering in the same change; design-taste stays opt-in.
    - point the navigation text "observability error boundaries" at operations: jini-observability-boundaries moves there.

## Memory profiling (owner via tovu-93, 2026-12-06)
- [x] Jenzi desktop: put a memory summary chip in the Settings area (done 9cf748b). Clicking it opens a modal with the full breakdown: an App group (main, renderers, GPU) and a group per running app preview (server, agent, children), each with a Stop button.
  - Iron rule: the AI gets a read tool for the same numbers (diagnostics.memory.get). Jini 0.7.9 will ship that tool plus a chip+modal composite. Until then use a thin Jenzi tool over the same sampler, and swap both when 0.7.9 lands.

## Owner UI round (2026-12-06, jenzi-66, uncommitted in apps/shell)
- [ ] Owner: grey behind the white main section looks off (later).
- Logo alternates the owner kept: ADS-memory/knowledge/brand/alternates/ (two hard-hat Js).
- [x] **Brand logo (owner 2026-12-07):** DONE (apps/shell/brand/, desktop-brand.mjs, dev Jenzi.app copy in .jenzi-desktop-data; LSDisplayName=Jenzi). Owner to confirm dock tooltip. the claw-hammer J (Higgsfield job 5253f72f), with white and black tiles made as edits ca1a0878 and f1764957. Assets are in .local-artifacts/brand/ (marks, 1024 Mac icons, .icns). Codex job jenzi-brand-logo (v2) is wiring the sidebar mark (white tile on light, black on dark) and the favicon. Mac dock (owner): ALWAYS the black icon, and the hover name must read "Jenzi", not "Electron". All icons are being saved in the repo with a README. Report: reports/jenzi-brand-logo-report.md.

## Plugins + Agent plugins (owner 2026-12-07)
Owner: two SEPARATE features. Regular plugins = HTML/JS; agentic plugins = agent plugin spec (look up online). One plugin can be both; Tovu shows a combined one on both screens but only Plugins can enable/disable. Build as feature slices with their own packages, self-test locally (ONE heavy run at a time, heavy.lock), then Codex reviews -> proposes fix -> Claude cuts over-engineering -> Codex fixes.
- [x] OWNER 2026-12-07: from now on CODEX plans -> Claude approves -> Codex builds (local launch.sh). Next Codex job after the two Sonnet packages land: plan the shell wiring + bridge + self-test, review the packages. (audit 2026-12-08: done)

## Cross-check of today's work (Codex jenzi-verify-today, 2026-12-07 evening)
- [ ] Known red, outside scope: Pages step 4 ("shipping.publish_plan is not available"), app-backend members (no data endpoint), native observability. 2026-12-08 triage (reports/jenzi-known-reds-report.md): Pages and members are unbuilt features, blocked on Jini/Tovu answers (non-force Pages ref update; no-mail member provisioning + origin/cookie isolation). Plans: reports/plans/known-red-{pages,app-backend-members}.md. tovu-04 correction (2026-12-08): both exist on Jini main and ship in 0.7.9 once the OWNER says to publish. Pages: github-pages target `requireExistingBranch` + `fastForwardOnly` (Jini 4273be825). Members: `createMember(..., {ownerProvisioning})` in user-management member-sign-in.ts (Jini 5ba977d7a). Stay known-red until 0.7.9 is on npm. Member sign-in exists (cms password-sign-in.ts). Isolation = a per-app Electron session partition (Tovu desktop-auth.ts sitePartition).
- [x] Codex jenzi-restructure-a: runs 00-06 (boundary guard, CI gate, Sidebar Links, Observability, Add-ons, Settings, Shipping). Then batch B (07, 09-13). Run 08 unheld (local theme engine). Batch C = 14-21 on LOCAL code, except run 16 (Workspace undo) waits for Jini 0.7.9's per-scope undo. DONE, committed 24790d2 (boundary findings 235→175; tsc, ratchet and checker tests green on Coordinator recheck). Note: Corepack downloaded pnpm 9 into scratch by accident.
- [x] Codex jenzi-restructure-d/d2: runs 20 (Chat React), 21 (Chat Node), 22 (desktop Voice) committed (boundaries 55→9).
  - Strict zero is open: 9 Workspace/Starter edges cross the held run 16 seam.
  - Pre-existing dock-parity flakes on both trees: native resume :562, watchdog :168, multi-agent :526.
- [x] Offline font bug fixed (Google Fonts now load after window load). OWNER OPTION: self-host Inter Tight and JetBrains Mono WOFF2 like Tovu Glass (needs a download).
    - tovu-04 (12-08): one engine per person is DELIBERATE. In Jini, the execution-settings-ledger.ts:41-45 localCli.* key is user-scoped, and Tovu behaves the same. Per-dock engines would be a Jini 0.7.10 ask (workspace-first read or per-conversation override), logged as a candidate. No app-side workaround.
- RULE (owner 2026-12-08): if Codex runs out of credits, STOP coding (no Claude fallback), note where it stopped here, and wait for the owner in the morning.
- [x] Theming phase 1 done (dd15880, a55732e, c2bb5ed): adopted Jini contract, helpers and fallback, -431/+72 lines, 81/81 green. Phase 2 (runtime and first paint) is held until Jini ships them.
- Jini overnight (tovu-04, 2026-12-07, branch codex/jini-bugs-1207): Pages fast-forward-only opt-in, owner-set ACTIVE member, BYOK presetCredentials fill-when-empty. When they land: unblock Ship step 4 and app-backend members, and drop Jenzi's local BYOK copy.
  - MCP OAuth redesign (owner rule relayed by tovu-04, 12-07): third-party sign-ins open in the DEFAULT browser, never an in-app window, with a loopback or deep-link callback. Round C must be planned that way.
  - Held for the Jini 0.7.10 plan: incident ID, admin-surfaces gaps. No HTML/JS plugin runtime in 0.7.9.
- [x] Suite sweep KILLED 2026-12-08 09:55 PT, mid-run, on an owner order relayed by tovu-04 (load 273). Partial findings are in reports/jenzi-suite-sweep-report.md: 7 stale-test candidates staged in scratch, plus plans for app-backend members and shipping pages. It still needs re-running in Codex Cloud. From now on, NO local tests; cloud or GitHub Actions only. (checked 12-18: subsequent cloud sweep recorded in jenzi-suite-sweep-report.md)
- [x] Kept-red AI cases fixed 2026-12-08: list_agents route 4009601, Ship receipt 53666ca, progressive inventory 4e88681. The per-phase probe red waits on a Jini ask (reports/jenzi-jini-asks-inventory.md). Reply-reattach plan APPROVED. Reattach BUILT, 012ef6c (4 reds went green twice). AI-red fixes VERIFIED with 0 High and 2 Low; fix-verify-lows and verify-reply-reattach queued. Earlier thread ids:

- [x] (owner order relayed by tovu-86, 2026-12-08) CI on push and PR, plus the every-tool coverage gate (shrink-only exceptions, target 0). Plan running in the cloud: 6b186b1f-18ec-83e8-bf17-3ce71a15418a. Approve it, then build, then report proven/total to tovu-86. Running alongside: fix-verify-lows 6b18666d and verify-reply-reattach 6b186693. (checked 12-18: 20fc32f and 538f8bf)
- [ ] (2026-12-08) Code-practice refactor (owner question via tovu-86). (1) Delete apps/admin: 132k lines, dead pre-rename Tovu copy, NEEDS OWNER OK. (2) Shrink-only ESLint gate (50/80 lines, complexity 10, two-object args) in CI. (3) Split the 6 biggest files, move the 9 .tsx files' state into hooks.ts, drop the 17 re-export shells. Starts after the CI build lands. No JINI_READ_TOKEN needed, because Jini is public.
- [ ] (2026-12-08) Jini 6d91ed04 can now be fetched (branch software-engineering-plugin-0.3.0). After batch A: rerun the full fixture, freeze the bootstrap allowlist, and fix the 5 Shell reds. When tovu-86 says the merge to Jini main has landed, re-pin to the merge commit or published version.
- [ ] (2026-12-08) Opus review of batch A: ACCEPT-WITH-FIXES. Behaviour is preserved, but some one-caller helpers exist only to dodge the counter. Send cloud-fix-batch-a-overengineering.md AFTER batch A finishes. New rule: no counter-dodging helpers.
- [x] (2026-12-08) Owner rule: accept tovu-86 requests unless bizarre; destructive or outward-facing actions still go to the owner (saved to Claude memory).
- [x] (2026-12-08) Owner-request audit (local Codex, 94 requests): DONE 65, PARTIAL 16, LOST 5, TRACKED 4, IN-PROGRESS 1, OBSOLETE 3. Re-tracked from LOST/PARTIAL: (checked 12-18: audit complete, with outstanding requests tracked in the subitems below)
  - [ ] Chrome microphone input not working: diagnose.
  - [ ] Jini agent-plugin publish: tovu-86 is merging software-engineering-plugin-0.3.0, then publishing; re-pin after.
- [ ] (2026-12-09) Nits for the next batch: (a) chat.ts `preserveNumericDiagnostic` wraps input as `{value}`, so its record guard never fails; check `value` directly. (b) project-tools.ts special-cases `workspace.write_files` at registration; move the legacy-map `anyOf` into its capability entry.
- [x] (2026-12-09) Owner: run the plan §5 real chat check on desktop (BYOK model, /agent-chat), prompt in reports/plans/jini-0711-switch.md §5. (checked 12-18: 5d950e5, with the owner-approved local CLI check)
- [ ] (2026-12-09) Owner: WAIT for the next Jini round. tovu-86 is queueing the paging and redaction gaps. When it ships: repin, delete the turn.ts JSON walker and the ainsep catalog example re-attach, then plan the native cutover (Phase B).
- [ ] (2026-12-09) BYOK chat check: NOT TESTED YET (no key). No Anthropic or OpenAI key is saved in Settings → AI agent → BYOK. The owner adds a key, then rerun the plan §5 prompt on BYOK.
- [ ] (2026-12-09) Main CI run 48419913504 (main 3a708f2, Jenzi now public): setup passes, 8 red files vs the 7-file baseline. Still red (baseline): app-backend, shipping, design-samples, starter-contrast, agent-plugins conformance. Now PASS: agent-plugins.test, engineering-guidance (Jini 6d91ed04 now reachable). NEW reds:
- [ ] (2026-12-09) WAIT (tovu-d6, owner request): Tovu and Jini trial parallel CI shards balanced by time, affected-only tests for local and PR runs (full suite at release and nightly), and a build/test cache on 12-10. Jenzi adopts it only after it's proven and a recipe arrives; don't start before then. Jenzi already has 3 timed shards (development/ci/run-suite.mjs).
- [ ] (2026-12-10) Phase B native cut (plan jini-0711-switch.md §6a): build it with a Claude subagent on a branch in the main checkout, then prove it in branch CI.

## Backlog push (2026-12-10, branch jenzi/backlog-1210, Claude helpers)
- [ ] Baseline CI reds plus Ledger as default starter design (helper baseline-reds).
- [ ] Phase B native tool cut, Neon second opinion first (helper phase-b).
- Waiting: Jini 0.7.13 redactValue fix, affected-only CI recipe (Tovu/Jini trial first). Microphone: owner handles. Real-AI check now runs through the CLI engines (no key; real-chat-expo helper 12-10); the BYOK key path is optional and owner-only.
- ON HOLD (owner 12-10, wanted later): GitHub Pages publish (known-red-pages.md) and app-backend members (known-red-app-backend-members.md; Neon review in the scratchpad). Focus now: React/Expo app creation fundamentals. The 7 structure-guidance plugins were not loading locally (app-structure helper).
- LATER (owner 12-10, after fundamentals): generated React apps get their own automated checks/CI (lint, typecheck, tests) set up when Jenzi creates them.
- Owner rule 12-10: AI under test = Sonnet 5.5 medium; Codex may run tests, Claude builds fixes.

- [ ] (owner 12-14) Once the Codex job jenzi-fast-apps-1214 comes back, a PEER session (not Coordinator cf7bdc7f) runs a live demo of the per-app checks (tests, style checks, oxlint, tsrs, complexity, no cycles) on an app.
- [ ] (12-15 night) Claude stopped for credits. Backlog: the historical Jenzi bug list (current in JPL); combined list: the private Jini handoff material (see CLAUDE.local.md). Phone QA (777f3d4, run 49743558407) unproven; owner wants glass screenshots on qa/phone-screenshots. phone-qa.yml was pushed straight to main (d66421d) without approval.
- [ ] (owner 12-16) Next Codex batch is collecting in ADS-memory/codex-jobs/next-batch-1216.md (item 1: Codex independently re-checks for unnecessary restrictions after the Opus gatekeeper agent). Send only after the iPhone cloud run works.
- [ ] (owner 12-16) When a kuinetic release ships `llms.txt` (setup + one row per effect, web/native), add "after installing kuinetic, read node_modules/kuinetic/llms.txt first" to the how-jenzi-works guide. Until then the assistant digs through dist .d.ts files. Built and published by the Kuinetic session after the owner says yes.
- [ ] (owner 12-16) Tool gaps the owner flagged. Assistant: no remove/update/list-packages tool; no web-preview screenshot or click; no phone screenshot; cannot start the phone preview or clear Metro's cache. Coordinator: cannot type in Jenzi's chat or click its cards, because the running Jenzi starts without the debug port (JENZI_CDP_PORT, apps/shell/desktop.mjs:55) that the e2e tests drive. Plus the one-copy rule: packages Expo Go ships resolve only from the shared SDK copy (features/preview/src/server/expo-phone.ts:84). Stillwave's Android Worklets crash is two react-native-worklets copies: @expo/ui uses the SDK copy, kuinetic uses deps/node_modules.
- [ ] (owner 12-16) Codex turn 01a2804b on thread 01a268d5: the historical Jenzi bug list (current in JPL) batch (skips agent door 16-17, screenshots 13-14, phone run 8). Stillwave's duplicate Expo packages moved to workspace/.stillwave-dup-backup-1216 so the owner can test animations now.
- [ ] (12-16, takeover by jenzi-dd) Open items from the peer handoff that weren't tracked yet:
  - Always-on: Jini builds it on by default inside AssistantHost (jini-7a). Jenzi only bumps the version; no hand-wiring.
  - iPhone cloud run 3 (49870161588) never got a macOS runner. Retry when the org queue is quiet (3 of 5 runs used). The owner wants the Liquid Glass shots: phone-qa-ios-0 artifact, out/ios/probe/shots/probe-glass*.png, probe-swiftui-glass*.png, out/ios/probe-vanilla/shots/vanilla-native-tabs-glass.png.
  - Stillwave Android: owner to confirm the worklets crash is gone after the duplicate move, then send the cause and whether the animations play to kuinetic-83. deps/package-lock.json still lists the moved packages (Codex bug 1 must stop a reinstall from bringing them back).
  - Screenshot bugs 13-14 wait for the agent door's page tools. Agent door = item 0 of next-batch-1216.md and replaces bug 17 (dev backdoor).
  - After Codex's batch: Codex verifies its own work, then the Coordinator checks Codex.
- [ ] (owner 12-16; Jini 0.7.27 + agent-door published 12-16 22:20, pin + wiring queued to Codex) Phone driver: Jini builds it as an agent-door unit (simulator, emulator, real Android over adb; no real iPhone). Lets agents open, screenshot, tap and read Expo Go. Jenzi uses phone.screenshot for bug 14 and one-click send to the assistant. Bump when jini-7a publishes.
- [ ] (12-16) When Codex turn 01a2804b finishes (waker by7h4cgh5): run `touch /Users/la/Programming/.artifacts/go-rn-ai-plan` to release Jini's in-app AI module plan (Codex Cloud, jini/rn-ai-plan). Slices wait for the owner to pick the first app.
- [ ] (owner 12-16, later, not now) Design page: drag individual pieces inside a screen (button, heading, image) to move and resize them, saved back into the screen's HTML/CSS. Today a screen is a sandboxed iframe (features/design/src/react/ScreenFrame.tsx:60) that you can only move as a whole; edits go through the assistant ("move the button up"). Related: screens are static, with no scripts, so there are no clickable prototypes. Also check live that dropped reference images can be placed inside a screen (img-src data: only).
- [ ] (12-16 night checkpoint, jenzi-dd) Paused for the night at the owner's word (relayed by jini-7a). Resume in the morning:
  - Android: adb is installed (/usr/local/bin/adb). The owner pairs over Wireless debugging (pairing code + IP:port, then the main IP:port). Then `adb pair`, `adb connect`, a screenshot, and tapping through Pass Around. Codex then wires agent-door 0.7.27 into Jenzi (queued, along with the pin to @jini-ai/* 0.7.27).
  - Retest the phone error round trip (bug 36 / #34 bridge) with the owner: rescan Pass Around, tap Test error, check the panel, phone_logs and the assistant. Then have the assistant remove the Test error button.
  - Codex turn 01a2804b finished overnight (last commit 781c069). Held per pause: no next turn sent, go-rn-ai-plan not touched. Morning: check CI, then send the next turn (items 9-13, bug 21, item 14, bugs 25-36, any Drive 3-7 items not yet landed).
  - Jini steward from 12-17 is jini-0d.
  - Not yet sent to Codex (paused): a preview 400 shows as "Build an app to see a preview", and nothing warns when browser and server code differ (Drive 7).
- [ ] Jini gap jobs fix/jenzi-gaps-specs-A/B-1219 (jini-98 12-19). When they publish: B7 pass `'jenzi-codex-state-v1'` as the host session-key encoding option; A3 keep the agent-guidance pin until jini-98 confirms the shipping version. Specs for C1 bounded byte body and C2 raw stdout runner: job G2, report ADS-memory/reports/jini-gap-specs-2-1219.md, then send its path to jini-98.
- [ ] When Jini #209 publishes (jini-98 ping): swap A2 handleRendererFaultV1, A4 detectAgentsStream + NativeDiscoveryPolicy, A6 agent-door prepareDisplayClaim, A7 vibecoding planTurnUndo + createNativeTurnCapture, A8 platform/fs openDirectoryAliasIndex + createMarkedDirectoryStore, using the Jenzi file:lines in ADS-memory/reports/jini-gap-specs-1219.md. A3: keep the replay pin.
- [ ] When Jini #210 publishes: swap B1 daemon/surface-exchanges createWindowExchangeDelivery, B4 canvas createDesignCanvas (opt-in commands), B5 admin/agent-plugins createAgentPluginsController (operator overload), B6 agent-plugins/lifecycle/yauzl ZIP admission, B7 daemon/store/agent-sessions fenced store (pass Jenzi's legacy key encoder 'jenzi-codex-state-v1'). Host wiring stays in Jenzi. File:lines in ADS-memory/reports/jini-gap-specs-1219.md.
- [ ] When Jini #213 publishes: swap C1 http-kit/node-bridge readBoundedBytes + sendBoundedBodyRefusal (Design binary bodies), C2 platform/shell execFileBytes (Android screenshots). File:lines in ADS-memory/reports/jini-gap-specs-2-1219.md.
- [ ] (12-19) When Jini publishes vibebin (byte FileChange, 0.7.30/31): adopt it for #27 phone images per ADS-memory/reports/debate-1219/decision.md Q1.
- [ ] (12-19) When Jini publishes deleteb (turn-scoped delete approval and native-delete hook, opt-in ports): wire both into Jenzi. Design per jini-98 12-19: it batches all delete calls in ONE assistant message into one card, and the card may offer a turn-scoped grant for a directory (the owner picks it, so "always ask" holds). Keep the PR #27 guidance (all paths in one call, in one message).
- [ ] (12-19) project-tools.ts split by layer (decision.md Q2): launched 12-19 as PR #30 (job U).
- [ ] Stillwave #4/#5: DEVICE-BLOCKED (needs an Android device). Owner 12-19: later; no jobs to be spent on them.
- [ ] (12-19) Before the first local AI test: evals/run.mjs fails at start with "Cannot find package @jini-ai/devops" (imported by apps/shell/server/port-plan.ts). Check the install or dependency first. AI tests stay held until the swaps and fixes are in and CI is green (owner via jini-98 12-19).
  - When AI tests start: a local dev build on the latest Jini packages is enough. No push or publish needed (owner via jini-98 12-19).
- [ ] (12-19) Next Jini publish (#209 A, #210 B, #213 C, vibeprior): bump vibecoding off 0.7.12 (legacy `prior` restore points fixed upstream) and do the swaps listed as "not published" in ADS-memory/reports/jini-bump-0730-1219.md (PR #32). If job R2 stopped on a 404, redo agent-plugins 0.7.30 and cms 0.7.29 once their tarballs download (jini-98 pings).
- [ ] (12-19) After job R2 finishes on PR #32: a swap job branching from jenzi/cloud-jini-bump-0730-1219 for the parts in 0.7.30: #159 opaque-origin (apps/shell/server/local-access.ts, skipped 12-18), #160 log sink, #183. NOT #158 launchChild or #162 (still open in Jini; jini-98 correction 12-19).

- 12-19 night: 0.7.31 bump job R3 (thread 6b26f429) on PR #32 folds in #18/#27-#31/#33. NEXT after it is green: swaps from Jini #209 (A), #210 (B), #213 (C), #251, plus the 2 audit swaps (dependencies.ts verifyPackageLock, engine-liveness to platform/process listProcessUsage). Then coverage-1219.md and the AI tests in parallel.
- When PR #32 (0.7.31 bump) merges: update the handoff and close the corresponding JPL to-dos, then send jini-98 "ready to compact" (owner order, to save credits).
- OWNER CORRECTION 12-19 (via jini-98): NO AI tests until the Jini refactor is finished: every app copy from the Jini-first audit swapped to Jini or moved into Jini. Order: 0.7.31 bump, then the bug pass, then the refactor (audit swaps + #209/#210/#213/#251 + already-specced moves as Jini ships them), then coverage. AI tests only on jini-98 go.
- 0.7.32 (Jini jobs mvjenzi + mvjenzi2): C1, A4, A7, A2, B1 (window-token binding), B4 (canvas host policy). Do NOT build any of them in Jenzi. Swap them when 0.7.32 publishes. Also coming: file-diff, PageHeader, generated-app checks (mvmisc/mvleft).
- OWNER 12-19 ~13:50 (via jini-98): AI tests START as soon as our own swap PRs (#34/#35/#36) merge; open Jini gaps do not block (rerun affected cases when each ships). In parallel: cloud full suite (codex-jobs/full-suite-1219.md) + coverage (coverage-1219.md). One line to jini-98 at each start and finish.

## HANDOFF 12-19 ~14:00 (jenzi-82, before compact)
- Live cloud jobs: R3 (6b26f429) 0.7.31 bump on PR #32; swap PRs #34 (S1), #35 (S3), #36 (S2), all ready, base jenzi/cloud-jini-bump-0730-1219, CI pending. Logs: scratchpad/cloud/{R3,S1,S2,S3}.log.
- Watcher: scratchpad/watch/watch.sh (background; exits when any open PR changes state). Re-arm after each wake. The 25-min cron 7f9e8040 is deleted (jini-98: no timer wake-ups).
- Merge order: review diffs for banned moves, then merge #34/#35/#36 into the bump branch, then #32 into the eval branch. Then send jini-98 "bumped, merged <sha>, CI <...>" and "ready to compact".
- After the swaps merge, start in parallel: the AI tests, codex-jobs/full-suite-1219.md and coverage-1219.md. Send jini-98 one line at each start and each finish.
- Jini 0.7.32 (mvjenzi/mvjenzi2) brings C1, A4, A7, A2, B1 and B4. Do not build them in Jenzi; swap them on publish and rerun the affected AI cases.
- Local eval-branch commits are not pushed yet: TASKS and briefs. Push them when #26's CI isn't running, to avoid cancelling it.
