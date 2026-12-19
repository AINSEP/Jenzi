# Jenzi — task list

Working list, kept current by the coordinator session. Committed so it survives
any session ending. Last updated: 2026-12-10.

Ports: studio `:5273` · admin `:5373` · server `:5473`.

---

- [ ] Codex batch 12-15 (owner OK): Jenzi takes agents/models/BYOK providers from Jini (Hermes etc. in Local CLI), FileTree 0.7.23, land Savant PRs #5/#6 onto live branch, Check code real type check, old real fixes. Brief ADS-memory/codex-jobs/jenzi-jini-dynamic-1215.md; audit ADS-memory/.local-artifacts/hardcoded-audit-1215/findings.md.

## Now (2026-12-10): Web, Mobile or Both apps (branch `jenzi/backlog-1210`)
Spec: `ADS-memory/specs/web-mobile-both/spec.md`. The owner approved it on 2026-12-10. Claude builds each step, and Codex checks it.
- [ ] Slice 1: kind label, Preview by kind, Expo row only for phone apps, remove the Expo web export.
  - Built 2026-12-10 (last commit 4d802cc). Waiting on: CI run 48686147434 and the Codex check (codex-jobs/jenzi-verify-slice1.md). Slice 2 should drop react-native-web, react-dom and the app.json web block from the Mobile starter if Codex agrees they are dead weight.
- [ ] Slice 2: core/mobile/web starter, core boundary guards, bundle check before the QR.
  - From the slice 1 Codex check (fix 4): Both's Web face still waits for the Expo SDK download (features/preview/src/server/linked.ts:328,346). Where the web packages come from has to keep one React pinned to Expo's. Options: Jenzi ships them (needs lucide-react, and React would split 19.2.4/19.3.0 unless pinned) or a small web-only download with its own approval card.
- [x] Slice 2b: move NEW Web and Mobile apps off `src/` onto the core/ mobile/ web/ layout (render.ts, expo-phone.ts, projects.ts path policy, tool descriptions, ~26 e2e tests that write src/App.jsx). Split from slice 2 on 2026-12-10, where slice 2 does the Both starter plus guards. (checked 12-18: e840cea)
- [ ] Slice 3: "+ Add web face" / "+ Add phone face" (prove it on one small app).
  - 2026-12-11 15:35: Savant jammed by other apps' packs (bugs request came back empty after 31 min), so ALL of step 3 + the 4 audit fixes went to cloud Codex as one task: https://chatgpt.com/local/6b1c8585-7d24-83ea-9cf3-5ce60ca931a7 (brief ADS-memory/codex-jobs/cloud-slice3-batch.md, inputs reports/plans/slice3-savant-part-a.md and savant-audit1-fixes.md). Next: a second Codex task reviews its diff. Savant bug fixes go through OpenCode afterwards.
  - 2026-12-11 owner: Savant (Subquadratic, free preview ends 12-13) writes slice 3. Codex applies all its diffs in ONE batch, with request 1's 4 real fixes, and CI runs once. Plan: R3 (faces manifest + kind), R4 (server add-face op), R5 (button, useAddFace, tests first), each question carrying the earlier diffs. Plan: reports/plans/slice3-add-face.md route B. Savant answers: .local-artifacts/handoff-1211/.
  - Carried from slice 2: new-layout Both apps compare pinned files byte for byte against the current template. Accept earlier pinned versions by digest, as the old layout does.
  - Carried from slice 2: there is no faces manifest yet (kind still comes from platform). Add it here, because Add-face needs it. Watch out: it changes npm workspaces and the lockfile. Old Both apps keep packages/core, checked by digest.
- [ ] Slice 4: the chat loads all Expo plugin skills (waits on Jini 0.7.13 and the owner's OK to publish).
  - 2026-12-11 (Jini steward): redactValue shipped in 0.7.12; Jini is now at 0.7.15, published (core, protocol, agent-runtime, daemon, chat, agentic, agent-plugins, desktop-host, provider-plugins, plugin-catalog; the rest stay 0.7.12). No new publish needed. Still waiting on Jini: the Expo skills updated past SDK 55, the software-engineering-plugin 0.3.0 merge, and the Expo onboarding skill. Jenzi side: bump to 0.7.15 (a download, so ask the owner).
- [ ] Traces in a throwaway SQLite file (owner 2026-12-11: make it the Jini standard). Jini's `@jini-ai/provider-plugins/observability-sqlite-trace` is built (eb7808d22, not on npm yet). The ErrorReporter link already exists: pass the SQLite observability port as createErrorReporter's `observability` (or combineObservabilityPorts with Sentry/OTel). Jini is adding readTraceTimeline({ db, by: { incidentId | runId | traceId } }) and a node:sqlite CLI `trace-run.mjs trace.sqlite --incident ERR-…` for 5 Whys, and will message us with the version. When it's published: wire it in Jenzi (ai_trace sink + observability port, `{ path, app, scenario, commit }`, host SQLite driver), and add one CI test where a scripted turn fails on purpose and the run, the tool call and the error with its incident id all land in the file.
- [ ] Slice 5: Expo page with top tabs (Account, Development builds, Test builds, Store release, Updates, Notifications), Android first. Open: build in Expo's cloud or on this Mac.
  - Owner 2026-12-11 DECIDED: build in Expo's cloud first; when it hits a rate limit or quota, fall back to building on the Mac. Jini queued it for 0.7.17 in @jini-ai/agent-plugins (backlog e6da844): EAS by default; a local Mac build only on a recognised EAS refusal (rate limit, quota or queue cap); other failures are reported, not retried locally; the tool result says which path ran and why, so step 5 shows it. Depends on Jini feat/expo-onboarding-skill (dd4ea8596) merging.
- [ ] After slice 3 and the trace land (owner 2026-12-11): Codex or Savant tries the WEBSITE version of Jenzi (browser, not desktop, to spare the Mac) with the SQLite trace on, records what works and which calls are made, and we go from there.
- [ ] SQLite trace (owner priority 12-11): cloud Codex wiring Jini 0.7.16 trace on branch jenzi/sqlite-trace-1211: https://chatgpt.com/local/6b1c94b6-44a4-83e8-a514-9b5f8dcff1ab (brief ADS-memory/codex-jobs/cloud-sqlite-trace.md, Jini inputs in codex-jobs/inputs/). Includes traced CI runs (trace-<shard> artifacts). Next: merge with step 3 branch, then headless traced test runs and 5 Whys per failure.
- [ ] Codex Cloud verify of slices 1/2/2b (web-mobile-both) RUNNING 12-11: report and failing tests pushed to jenzi/verify-wmb-1211.
- [ ] **PAUSED 12-17 (owner via jini-0d):** no new stress-test or swap runs, and no tool-description rewrites, until Jini ships the shared tool-description template, lint and findability test (Jini/ADS-memory/reports/tool-description-standard-proposal-2026-12-17.md). Swap round result: both swaps blocked on Jini J33-J35 (J33 pathContains fails open). Audit: Jenzi 6/10, see Jini stress-test-2026-12-17/jenzi.md.
- [ ] QUEUED after the bug job (owner via jini-e6 12-18; AI tests as Codex Cloud tasks after the fixes land under the owner's profile, go from jini-e6 only): suite-mode eval runner + cloud setup + task prompt (15-30 cases in one session, reset between cases). Brief ADS-memory/codex-jobs/evals-one-session-1218.md. Start only after tonight's bug jobs (app-bugs-1218, app-bugs-approvals-1218) and the remaining Jini swaps (local-access #159, raw spawn #158). No AI or stress test runs until the owner says. Cloud runs need an owner OK for a paid-model CI secret.
- [ ] QUEUED overnight 12-18 (owner via jini-e6): Codex jobs A (CI without Jini checkout, self-hosted Inter Tight, TASKS cleanup), B (api.ts router + chat-runs swaps, #35 recheck), C (adopt published Jini items), D (design canvas drag/zoom + Applied lines). Briefs ADS-memory/codex-jobs/overnight-*-1218.md; run one at a time after the suite job.
- [ ] HOLD 12-18: no structural or placement changes until the owner's three-model debate (Claude + Codex + Gemini Neon; all three must agree). Background removal, mask, outpaint and AI image/video come from Jini @jini-ai/integrations/media-providers. Do not build them in Jenzi.
- [ ] Stale comment "As in Jini's Android driver" at features/preview/src/server/phone-usb.ts:7 (Jini has none, per jini-e6 12-17): fix or drop next time that file is touched. Chat-history.sqlite read for per-tool AI counts: waiting for the owner's yes.
- [ ] REAL-AI SUITE (owner 12-11: "make sure all the AI stuff is working"; GDate paused). Codex Cloud builds evals/ on jenzi/real-ai-evals-1211 (brief ADS-memory/codex-jobs/real-ai-evals-1211.md): 8 scenarios covering web React, phone Expo, both faces, edit, repair, guidance, model picker and chat-only. Then run on the Mac one file at a time when jini-5e says "jenzi go" and load < 40.
- [ ] BLOCKED ON JINI (12-11): Codex CLI 0.176.0 exits 1 before its first turn on Jenzi's repair launch path (engine-policy.ts launchOptions repair=true -> userSettings:false). Error: "unknown configuration field `features.skills` for -c/--config". Fix on Jini codex/codex-skills-key ships in the next patch. Jini's steward later offered a test-only shim, now staged at scratchpad/codex-shim/codex (not in the repo). Repair evals run with PATH=<shim dir>:$PATH. It proves only that Codex starts, not skill isolation. Drop it when Jini ships the patch.
- [ ] Real-AI tests (Jini 12-11): LOCAL on the Mac, headed, Codex engine under the owner's ChatGPT login; no CI secret. One test file at a time, pause if load > 40, max two apps at once (DoItForMe and Sanaa first; check with the Jini steward before starting), trace flag on so each failure prints its trace-run command. Owner said yes 12-11, real-AI tests only (regular tests stay CI-only). Needs a slot from the Jini steward (jini-5e).
- [ ] DROPPED (owner 12-11): coverage drive. Brief ready, not sent: ADS-memory/codex-jobs/cloud-coverage-measure.md on branch jenzi/coverage-1211. Send only when main work is idle. Savant packs must stay small (100–300K tokens); subq-audit is getting a shared queue lock.
- [ ] Queued (owner 2026-12-11): GDate as the real-app test case. /Users/la/Programming/All-GDate has GDate-test (newest of the live Expo app, bitbucket gdate.git, 2025-11-17), GDate-old (same repo, 2025-06) and GDate (a newer GitHub monorepo restart, 2026-06). DECIDED 12-11 (Sonnet comparison): test case = GDate-test (shipped v1.1.9, Expo 51, 136 commits, layer-first logic/state-management/ui-hooks/mobile, Supabase + Square, 304 test files; dirty tree: work on a copy or branch). GDate (2 commits, Expo 54, only a profile slice, hexagonal) is the reference for the target slice shape and Expo 54 baseline. Step 1: Savant reads the live app's code and plans an Orc-BASH refactor plus how Jenzi would import and run it (NEVER send api-keys.ts, *.jks, .env*, android_playstore.json or google-services files). Step 2: Jenzi itself does the refactor and UI work, and we log its shortcomings and how to fix them autonomously.
- 2026-12-11 handoff (Coordinator PID 54194 -> new Jenzi session). Files: ADS-memory/.local-artifacts/handoff-1211/ (Savant q1/q2 and answers).
  - [ ] Owner 12-11: finish the Expo restructure (step 3 onward) with Subquadratic Savant writing the changes; owner leans to Codex applying them in ONE batch (needs owner OK: ChatGPT allowance 48%, under the 50% floor). Step 3 parts build on each other: paste each earlier Savant diff into the next question.
  - [ ] Savant request 1, real fixes to apply: observability.tsx:9 (keep server error/code/id), app-backend hooks.ts:19 (keep non-400 messages), server app-backend.ts:108 (500 with incident id, no double record), chat kit.tsx:15 (pass hooks prop). Finding 2.2 (app switcher) is false. ~30 inline-hook style items optional, after step 3.
  - [x] Savant request 2: the 4 open Jenzi bugs in Jini bugs.md (lines 30, 70, 486, 502) are already fixed in code. Mark them in bugs.md with file:lines.
  - [ ] Jini owner requests (bugs.md lines 11, 16: held-back work + Savant audit): add Jenzi to their Applied lines with SHAs.
  - [ ] Codex Cloud verify of steps 1/2/2b NOT sent (allowance floor); brief codex-jobs/cloud-verify-web-mobile-both.md is pushed.
  - [x] Owner decisions on Dec 14. Ledger is the starter default, Expo cloud comes first for builds, and the weekly 55% floor is soft.
  - [ ] Warn the owner: the first phone preview re-downloads the phone tools (now include Expo UI).
  - [ ] Restart the 5410 dev server once the old peer session (PID 1239) has ended. Never touch 5410-5419/9420 otherwise.
  - [ ] Adopt from Jini when jini-release-queue.md lists them published: typed error text with ids, tool-catalog cache, trace parentTrace, @jini-ai/ui browser tracing, plugin-skill alwaysLoaded; and the replayed agent plugins 0.3.0 (steward sends the npm version; then drop the ignored-errors.md:40 pin).
- 2026-12-11 evening (branch `jenzi/real-ai-evals-1211`): real-AI evals; Codex fixed bugs 0-3 and is doing gap-audit steps 1-2 (`codex-jobs/full-app-steps-1-2-1211.md`). Designs done, not built: app modules incl. /ai (`reports/plans/app-modules-design.md`), Google Play + App Store plugins (`reports/plans/app-store-plugins-design.md`), gap audit (`reports/plans/full-app-gap-audit.md`).
  - [x] Owner 12-11: Savant designs the eleven modules and four starter capabilities. Gemini 4 Neon (High) and an independent subagent review the designs before Savant writes approved code through OpenCode. The eleven-module design and both reviews are complete. The first approved slice is notifications. See `reports/plans/app-modules-savant-implementation-design.md` and `reports/plans/app-modules-notifications-slice-1.md`.
  - [ ] Savant implementation running for the first Jini slice on `feat/rn-app-modules-notifications`. Deliver a synthetic inbox and preferences with the React Native view, packed-install checks, and Metro CI. Jenzi's module installer follows as a separate slice.
  - [x] Revised all four starter designs, including host boundaries, interchangeable adapters and acceptance checks. See [revision 2](reports/plans/app-factory-starter-v2.md).
  - [ ] Owner 12-11 TODO (later, low priority): add **Desktop** as a third face next to Web and Phone (UI pattern + Preview + build). Owner notes their desktop apps are complex; design first (likely wrap the web face in Tauri/Electron vs React Native macOS/Windows).
  - [x] Owner 12-11 DECIDED: phone builds run in **Expo's cloud (EAS Build) first**; fall back to the Mac only when the cloud can't do it.
  - [x] Owner 12-11 DECIDED: web publishing to Cloudflare **pages.dev** is ON (off hold), and store-plugin step 1 (fake stores) is ON. Subquadratic Savant plans both first (free until Sun 12-13 night), Codex judges the plan, then build. Move jobs to Savant while it is free.
  - [x] Owner 12-11 DECIDED: pages.dev v1 defaults OK: owner's own Cloudflare account, automatic name shown on the card, no take-offline yet, linked Both waits for a hosted backend. Plans: `reports/plans/pages-dev-publish-plan.md` (Savant rev 2), store step 1 `reports/plans/store-plugins-step1-plan.md` (rev 2), judgment `savant-plans-judgment.md`.
- [x] CI red from today: "closing the shell during the first dependency scan" (EACCES on the read-only guidance plugins). The test was wrong, not the shell; fixed in 73e297b, green in CI.
- [x] Four e2e tests each copy the "make agent/guidance writable before deleting the profile" step. Make it one shared e2e helper. (4d7ee95; action-fixture's own copy folded in 9606ff0)
- [x] Metro came up on 5419, not 5418 as the port plan says. (e28c280: naming the default range 5410-5419 dropped the owner pins)
- Filed with Jini: the Expo UI skills still say SDK 55 and that a native rebuild is needed (shared-lessons inbox).

---

## Session 2026-12-04: visible shell (branch `jenzi/visible-shell`)

New `apps/shell` (Tovu-style, on Jini 0.7.5): `pnpm desktop` / `pnpm browser` (:5410). Codex builds, and the Coordinator verifies with real engines outside Codex's sandbox. Briefs and reports are in `ADS-memory/.local-artifacts/codex-jobs/`.

- Done: `3c46148` rename + hooks · `677c921` shell + React agent loop · `0920f18` Expo preview + fixes.
- Done: Tovu Assistant dock on the RIGHT plus 5 chat fixes, verified with real engines (Claude Expo hello + follow-up with session resume; New chat; Codex React).
- Small follow-ups: the dock starts closed after reload; Escape after picking a runtime closes the whole dock; Codex shows a "Check Messages" tool returning 404 (source unknown, not Jenzi's server); Codex React turn took 2m11s.
- Done: nav (Dashboard/Agent chat on top, Templates hidden), platform choice cards, auto-refresh on save, preview pop-out (browser + Electron), dock remembers its state. Codex verify job `jenzi-verify-1` (full access) reviewed everything: real Codex + pop-outs PASS; 3 small fixes applied (Code opens a real file, no CORS, shutdown drain).
- Next (from verify-1): agent cwd falls back inside the repo when a data override points there; Workspace Read can trigger a compile/Expo install and is marked read-only, and one busy flag blocks parallel reads; Run build/Refresh don't use the named typed actions; tell users the attachment limits at attach time; Expo export cache has no global budget (~/.jenzi is 734 MB); reuse `@jini-ai/core/text` for ANSI stripping; review `@jini-ai/vibecoding/react` workbench before extending the editor/diff.
- Done (verify-2 checked): agent cwd outside the repo and private (0700, no symlinks); source-only Read with parallel reads; buttons on the typed actions; attachment preflight; Expo cache capped at 64 MiB; Jini text cleaner. Real Codex Expo + React with an open pop-out PASS; Claude (explicit model) and agy reply.
- Next (from verify-2): Expo eviction can delete an open pop-out's export (pin active and last-good exports, then publish and evict under one lock); the shared Expo lock is held for 90 s installs and 55 s exports (split the install from publishing); Read vs Code disagree on invalid UTF-8; Claude with no model chosen fails (`opus[1m]` default can't be resolved).
- Done (verify-3): Codex resumes per thread, across a restart (one rollout for 3 turns); Claude resumes with no model chosen; Expo pins hold under pressure. CODEX_HOME answer sent to open-marketing-ae.
- **Real slowness:** about 48–56 s of every Codex turn is spent between process spawn and the MCP initialize response. Resume doesn't change that. ROOT CAUSE: Codex rebuilds its SQLite session index over the linked 4.8 GiB ~/.codex/sessions every turn (about 46 s). Fix: Jenzi-owned session store via Jini linkSessionStore (brief jenzi-codex-session-store.md, runs after jenzi-unlock). Later: Jini should give Codex a stable private index; warm app-server option.
- Next (from verify-3): Expo write can commit source and then fail activation (return saved-but-preview-pending); make publication recoverable; reconcile lookup with lease across processes; move a read-only snapshot API into Jini.
- Later: lift the sessionRef store and resume-or-fallback policy into Jini once (agreed with OM; tovu-96 fixing Tovu).
- Done (verify-4): agents unlocked (Claude bypass, Codex danger-full-access, agy print mode), with native edits reaching Code/Diff/Preview/pop-out and no cards on ordinary writes. Jenzi-owned Codex session store: Codex MCP ready in 0.75–2.7 s (was ~48–56 s), first text 3.7–5.3 s.
- Next (from verify-4): a native write can be overwritten by materialization (no shared lock), and concurrent turns can mix diffs, so use Jini revision/write machinery; rollout alias folders pile up (Jini/Codex should own stable paths and pruning); the user-wide agy `jenzi` MCP entry embeds one profile's receipt dir (make it profile-neutral); warm Codex app-server for ~1 s replies (ideally in Jini).
- **Jini bug (report to Jini):** `mcp__jini__check_messages` returns 404. Jini 0.7.5 advertises the message-relay tool, but `@jini-ai/daemon/dist/host/bridge.js` doesn't mount `messageRelayRoutes`. Fix in Jini's assistant host, not Jenzi.
- **Needs Leona:** sign in to Higgsfield (`/mcp` → higgsfield). Then generate the logo: J whose hook becomes a hammer, hard hat askew off the left. Leona sees it first.
- Next, after the logo is approved: use it as the Mac dock icon (replacing Electron's atom) and as the sidebar brand mark next to "Jenzi" (replacing the `</>` tile).
- Next: restructure per the Tovu/OM debate (features/ packages, apps/agent, tool-first, CI gates); a `react-engineering` Jini plugin with a public Orc-BASH write-up; the theme system (Classic + Glass + a dark "Obsidian" theme from Leona's reference images).

---

## Session `zana-10` — 2026-09-05 night

Picked up the handoff below. What changed since it was written:

- `41142bf` **the desktop project supervisor is committed** — 56 files that had been sitting
  uncommitted in the working tree. 225 tests green at the time of commit.
- `48234e6` **the desktop bridge could never load.** `package.json` is `"type": "module"`, so the
  `dist/preload.js` tsc emitted was ESM, and Electron cannot load an ESM preload into a
  `sandbox: true` renderer — it fails silently, `window.zana` never appears, and the renderer shows
  its bridge-missing state *from inside the desktop app*. Every symptom pointed at the window.
  `vite.preload.config.ts` now emits one bundled CommonJS `dist/preload.cjs`. `sandbox: true` kept.
- `301a45c` **the whole project lifecycle is now proven**, not just start/stop:
  `apps/desktop/tests/project-lifecycle.test.ts` runs create → provision → port → real
  `/api/health` 200 → orphan reconcile → stop against a real `apps/server` daemon.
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
- **The stale 107-node `Tovu-Runner` codebase-memory project has been deleted.** Only
  `Users-la-Programming-Tovu-Runner` (898 nodes) remains.
- Reports `00`–`19` live in `.local-artifacts/` — the folder AGENTS.md defines as session-only —
  while this file cites `11`, `12` and `17` as authority. They are committed, so nothing is lost.

**Gap 3 was misdiagnosed in the handoff below.** The Document tab is not a fake fixture: it renders a
real, working `@jini-ai/vibecoding` demo with live undo/redo, and `BaseChat.hooks.ts` calls the real
`propose_edits` tool against that same document. Its only fault was carrying no label, so it reads as
the user's own site. Deleting it — which the handoff and the dispatch both proposed — would have left
the composer's macros wired to a document with nowhere to render, turning them into silent no-ops.
It now carries a disclosure banner in Diff's voice instead.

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
| 2 — fake completed build seeded into Studio and fed to the agent | **done** | `9ed1310` |
| 3 — Document tab (misdiagnosed; labelled, not deleted) | **done** | `6f6833c` |
| 4 — chat history dies on reload | **done** | `9ed1310` |
| 5 — file tree never auto-refreshes (poll, not events) | **done, partially** | `6f6833c` |
| 6 — one hardcoded project | **done** | `41142bf` |

Gap 5 is only half closed: the tree polls every 4s because no `/api/sandbox/*` route streams the
daemon's `onFileChange` watcher. A real change-event route is still open work.

Desktop create flow: `cfb3381` (the New Website tab is the form; a 401 no longer renders as raw JSON
under Chromium's "Pretty-print" checkbox) and `c9f5c6d` (the form stops wearing the modal's card).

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

### Landed today

`2941a9f` token guard actually called · `dfef8e0` sandbox mounted + routes + pinned Node ·
`f071973` Workbench stops being a mockup · `d543fb8` **chat agent joined to the previewed app** ·
`c2ae036` terminal and suggestion chips removed · `6a6ba18` **a fresh clone runs** ·
`39e5c1d` desktop window drag bar · design reports `20`, `21`, `22`.

Root `vitest` now runs for the first time: **7 files, 158 tests, all passing.**

### In flight when this session ended

Two agents, on a frozen `window.zana.projects.*` contract:
- **supervisor-core** — main-process project registry, port-per-site, start/stop, boot reconcile
  with an argv identity proof. Must solve §8 of `reports/21`: the port travels via `env.PORT` and
  the app id is the child's cwd, so **neither appears in `ps -o command=`** and the proof is
  impossible until identifying material is put on the argv.
- **supervisor-ui** — renderer: projects grid, tab strip, the three-way view switcher, plus a
  ChatFab + assistant dock (overlay, so Tovu's FAB-clearance logic applies, unlike Studio's).

Neither was committed. Check the working tree before rebuilding anything.

### The end-to-end run: it works, and here is what is still wrong

A real coffee shop ("Half Six") was built through the UI and rendered in Preview. `d543fb8` is
verified three ways, including `lsof` on the live agent process mid-run. Six gaps, worst first:

1. **BROKEN — custom Tailwind colours are silently invisible.** The agent defines a palette in
   `tailwind.config.js`, uses it ~30 times, and *zero* of those classes reach the compiled CSS.
   Independently confirmed by curling the live dev server's CSS. **The agent then reports success
   after its own visual check** — it checks a throwaway server, not the long-lived one Preview
   embeds, which never recompiles after a Tailwind config change. This is the worst class of bug
   here: the product lies to the user. **Fix this first.**
2. **MISLEADING — the default landing state is a fake completed build** (`data/mock.ts:6-19`), and
   per `BaseChat.hooks.ts:135-139` typing into it feeds that fiction to the real agent as context.
3. **MISLEADING — the Document tab shows a permanently fake, unrelated project**
   (`data/vibecodingDocument.ts`). Delete it or make it honest. **Diff is the pattern to copy** —
   it says outright that it stays empty until a diff route exists.
4. **BROKEN — chat history dies on reload.** A real $2.69 conversation vanished; the files
   survived. Known: `BaseChat.hooks.ts:101-103` calls it Stage 4's job.
5. **MISSING — the file tree never auto-refreshes**, even after a run completes.
6. **MISSING — one hardcoded project** (`main.ts:38`). This is what the supervisor work replaces.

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
- The API token moved to `~/.zana/api-token`; `<dataDir>/api-token` is refused at boot.
- A desktop shell that STARTED the daemon stops it on quit; one that merely attached does not.
- Root `vitest` works now. `apps/server` still has no local `tsc` — use `../studio/node_modules/.bin/tsc`.
- `apps/admin` carries an accepted baseline of exactly 3 typecheck errors. Do not fix, do not let it rise.
- macOS has no `timeout`. **Never** `npm install` inside `apps/admin` or `apps/studio`.
- `git add -A` bit twice this session, sweeping other agents' in-flight work into unrelated
  commits. Stage explicit paths and check `git diff --cached` before committing.
- Zana is now indexed in codebase-memory-mcp (`Zana`), alongside `Tovu`, `Tovu-Runner`, `Jini`.

---

## Needs Leona

| # | Item | Note |
|---|---|---|
| L1 | **Tovu: four visual diffs** | `--fg-1` 24→16%, `--fg-3` 34→53% (only contrast *reduction*), `--radius-md` 8→11px, `--jini-*` warm→cool. Must be stated **in the `tovu-07` / `tovu-30` sessions** — they correctly won't act on approval relayed through me |
| L2 | **Tovu: "System" appearance on a dark OS** | Settings panel used to go dark inside a light admin. Now stays light — consistent, but removes the only dark UI "System" could produce |
| L3 | **Tovu: `AppearanceTheme` widening** | Real dark-mode fix spans two repos. Steps 1–2 must land together or Tovu's Settings control regresses |
| L4 | **RemixIcon default-flip** | Recommendation: **don't**. `11-remixicon-default-flip-proposal.md` |
| L5 | **Copyright holder** | LICENSE/NOTICE say "Leona Burime", matching Jini's NOTICE. Change to an entity? |
| L6 | **No git remote** | All work is on one Mac. Local commits only; nothing pushed anywhere |

**Declined by Leona — not open work:** credential exposure (11 tokens in `~/.bash_profile`, mode 0644, readable by any same-uid process). Recorded in `17-daemon-security-review.md`. Not in git — all 835 objects scanned, zero hits.

---

## In flight

- [x] **Wave 1, Codex (2026-12-07).** (audit 2026-12-08: all three shell fixes landed; Agent chat row removed) Every brief carries the REUSE RULE (Tovu first, then Jini).
  - **Cloud build, shell fixes:** https://chatgpt.com/local/6b16f65f-1db8-83e9-af57-d25c4bae7035. Branch base `jenzi/cloud-base` (ea0b4c8 + brief). Fixes:
    - remove the Agent chat sidebar row;
    - app names cut off in the sidebar;
    - dock-parity flake.
  - **Local plans (read-only):** `ADS-memory/reports/plans/{audit-old-plans,skills-integrations,observability,ship,app-backend,providers-voice-terminal}.md`. Claude approves or cuts each, then Codex builds.
  - **Local build:** plugins wiring (`jenzi-plugins-build`), waiting for load to drop below 16.
  - **Correction:** Preview errors to the agent, npm packages and undo ALREADY exist (gaps-design round). The build map was wrong; the audit plan will list what's really left.
- **Wave 2, Codex builds (2026-12-07).** All six plans are approved with cuts; see the review at the bottom of each in reports/plans/.
  - Running locally:
    - jenzi-build-observability (plan steps 1–6, no ID correlation or native delivery);
    - jenzi-build-providers-voice (BYOK providers, mic-only voice via @jini-ai/voice@0.7.8, Terminal fixes);
    - jenzi-plugins-fix1: DONE 2026-12-07. Rows match Tovu; tab gap fixed; registry now on Jini @jini-ai/plugins 0.7.8 SQLite; the Expo pin failure was there before.
    - observability: DONE 2026-12-07 (round 2). Every case is green except native (held). The screen now matches Tovu. Polish-1 (running) is styling the crash fallback and the BYOK Disconnect alignment.
    - providers: DONE 2026-12-07 (round 2). All 6 steps plus settings approval are green. BYOK Anthropic/OpenAI, mic-only voice, Terminal Close. Polish nit: the Disconnect button sits unaligned under Save key.
    - app-backend: DONE 2026-12-07 (partly). Separate private store per app, owner sign-in, typed records that survive a restart, and publish with approval are all green. The screens match Tovu. Report: reports/jenzi-build-app-backend-report.md.
      - BLOCKED: members, which needs an owner-added password member with no mail. No reusable Tovu or Jini 0.7.8 path was found, so I asked tovu-04. If there's none, it becomes a Jini ask. Step 5's member-visibility check stays red until then.
    - ship: PARTLY DONE 2026-12-07.
      - Steps 1–2 are green on fake GitHub: Download ZIP of the app source, and save/verify encrypted GitHub source and Pages tokens.
      - Step 3 (push) is BLOCKED: no published 0.7.8 source-only upload port. uploadBackupPlan wants CMS scopes.
      - Step 4 (Pages publish) is BLOCKED: the published Pages target force-pushes.
      - tovu-04 answered. Step 3 is unblocked: use the published `@jini-ai/devops/backup/upload` uploadPlannedContent with our own manifest. Step 3 (push) is DONE 2026-12-07 on fake GitHub: the UI and the AI share one owner-approved, non-force push, with zero writes on deny, replay or stale input.
      - Polish backlog for the push approval card (ship-scratch/shots/push-approval.png):
        - it's a card nested inside a card and is clipped at the bottom;
        - it shows raw hashes and a folder UUID. Show the app, repo/branch and file count, and put the hashes under Details;
        - "tip-moved" is raw text.
      - Step 4 is a Jini ask (below).
      - Step 5 (live run) is still held for the owner's repos and PAT.
      - Report: reports/jenzi-build-ship-report.md.
    - polish-2: DONE 2026-12-07. Five of six items are green:
      - Integrations Tools now sits in the row;
      - Records has a styled link and a status badge;
      - Records refreshes after the agent writes;
      - Design Taste hot-registers without a restart;
      - Probe face is confirmed test-only.
      BYOK first model is still OPEN. Tovu's own screen leaves it blank on cold start, and I asked tovu-04 which behaviour to copy. Report: reports/jenzi-polish-2-report.md.
    - Skills round A: DONE 2026-12-07. All 10 named cases are green and the screens match Tovu. The full shell typecheck is still red on unrelated shared-tree items: provider schema types, observability readHeaders, app-backend deps, terminal/voice types. Fix that in one cleanup pass after the current jobs finish.
    - MCP round B (Integrations, plan steps 5–7 and 9, no sign-in): DONE 2026-12-07. All 15 checks are green: add, probe, grant, off, delete; chat approvals; Claude, Codex and Antigravity calls; parity. The screens match Tovu. Report: reports/jenzi-build-mcp-b-report.md. Round C (OAuth) is held.
      - Polish backlog: the Tools button sits outside the server row card; Tovu puts it inside the row.
      - Polish backlog: after access is turned off, diagnostics can still say "Restart the assistant to unload it". Access itself is revoked at once. Asked tovu-04 which published projection removes the row. The Soon badge stays until this is fixed.
      - Asked tovu-04: plain HTTP to a non-loopback anonymous server (0.7.8 forces HTTPS), and whether access may use a verified listing before the first grant.
    - pin-7-plugins: DONE 2026-12-07.
      - All 7 plugins load from the local jini-se-plugin worktree at commit 6d91ed04. Six are on; Design Taste is off.
      - A plugin that fails its digest is refused on its own; the others keep working.
      - The old Expo pin test is green, and the Agent plugins page lists all 7.
      - Polish backlog: turning Design Taste on needs a Jenzi restart before the assistant sees it. It should hot-register through the installed-extension-tools reload, the same way Skills does.
    - polish-1: DONE 2026-12-07. The crash fallback uses the kit Try again button, and the BYOK Save key and Disconnect sit in one row. 3 red→green checks.
    - Polish backlog:
      - BYOK Model starts on "Custom…" with an empty red field. It should default to the provider's first model, the way Tovu does.
      - Check whether the "Probe face" fixture plugin is test-only.
  - Queued, one after another in the same tree:
    1. Skills round A (after fix1);
    2. app-backend (no email invites, no standalone);
    3. MCP round B;
    4. ship (no live GitHub run until the owner supplies repos and a PAT).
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
  - **Original polish-3 brief items:**
    - BYOK first model: copy whatever tovu-04 says (the polish-2 TODO reproducer is already written).
    - Integrations: filter federation.reports() against the enabled roster rows before showing them, which clears the stale "Restart the assistant" notice. Tovu's workaround until the Jini fix lands.
  - **Security note for app-backend members:** cookies are not port-scoped, so separate localhost ports don't isolate apps. Today the owner cookie is named per app, httpOnly, sameSite strict, path /api. Before members or a generated-app data endpoint ship, isolate generated app JS from the shell's /api origin: use a distinct hostname per app (<app>.localhost) or a separate Electron session partition per app window. Tovu has no reference for this.

- [x] **`workbench-wiring`** — DONE (`f071973`). File tree, Code, Preview iframe and Terminal are real against `/api/sandbox/*`, verified in a browser. `Diff` is a deliberate honest empty state — no route can report a baseline yet. `VibecodingWorkbench` moved to a fourth `Document` tab rather than being deleted, since a tagged HTML doc and a multi-file project are different artifacts

---

## Next

- [ ] **Make Jenzi all pnpm** *(approved)*. Blocked only on the tree being quiet. Requires the `link:` protocol, not plain deps: **`@jini-ai/server` and `@jini-ai/vibecoding` are not published to npm**, so a registry install cannot resolve. Delete `apps/{admin,studio}/package-lock.json`, align the `pnpm@9.0.0` pin with the installed 10.33.2, one root install
- [ ] **Gemini re-run** — a report was produced without working web search; re-run and see whether that's still broken. *Which report is not yet identified — ask Leona*
- [x] **Mount the sandbox provider** — DONE (`dfef8e0`). `apps/server/src/sandbox-routes.ts` via `httpExtensions`, deliberately outside `src/sandbox/`. Five routes behind the bearer gate. Cold boot ~18s (real `npm install` + Vite), warm ~14ms. Sandbox files survive a restart
- [x] **Sandbox loose ends** — DONE (`dfef8e0`). All 107 server tests now pass, `security.test.ts` among them — it had never once run
- [x] **Read Tovu-Runner's provisioner** — DONE. `reports/20-tovu-runner-app-registry-prior-art.md` quotes `reconcile()` and the registry schema in full, so the source is no longer needed for this. (Mined under stale urgency — the entry had since been corrected to say Tovu-Runner is not being deleted soon. Cheap, read-only, and still the design input for the app registry.)
- [ ] **App registry — preview persistence.** The port is `boot()` and nothing else: no id, no lookup. Files now survive a restart (fixed `projectName`); the running app still does not. Design input landed in `reports/20-tovu-runner-app-registry-prior-art.md`, which forces two corrections: prior art exists in **both** Tovu-Runner (the policy — argv-proof gating, four-outcome reconcile) **and** `@jini-ai/sidecar` (the primitives, already a Jenzi dep), so §7.2's "no prior art" is wrong on both halves. And **Jenzi cannot make the argv identity proof today** — the port travels via `env.PORT` and the app id is the child's cwd, neither of which appears in `ps -o command=`. Two fixes and a recommendation in §6.4 2026-12-08: linked Web+Expo pairs now restore after restart (see git log). React last-shown frame restores too (cut 2). Standalone Expo restore cut on purpose: its pane is phone-only, so there is no shown web view to restore.
- [x] **Jini change: forward `security` from `createLocalNodeDaemon`.** One field plus one ternary in `create-local-node-daemon.ts:309-316`, which currently hardcodes `mode: 'jini-local'`. `sidecar-strict` already exists, has no loopback exemption, and carries 8 tests — it is simply unreachable from the preset. Landing it lets Jenzi delete `installStrictApiAuth` entirely (audit 2026-12-08: done)
- [x] **Use one pinned Node runtime for sandboxes** — DONE (`dfef8e0`). `sandbox/runtime.ts` resolves `ZANA_SANDBOX_NODE_BIN`/`ZANA_SANDBOX_NPM_CLI` and falls back to PATH; `apps/desktop/src/sandbox-runtime.ts` decides the path, so the driver never learns Electron exists. npm@11.19.0 vendored and run on Electron's Node, since Electron ships Node and no npm.
  **What makes the pin real:** the pinned bin dir leads PATH. Pinning only the direct child pins almost nothing — `npm run dev` reaches `node_modules/.bin/vite`, whose `#!/usr/bin/env node` walks straight back out to the user's Node one level down. Verified with system Node removed from PATH entirely: install exited 0 and the preview answered 200 on v24.20.0.
  **Caveat — the pin only engages through the desktop shell.** Running the server standalone (`pnpm dev`) still gets the PATH Node: confirmed live, Studio's terminal reported v24.2.0, not the pinned v24.20.0. That is the documented fallback, but it means dev and desktop run different Node majors.
- [x] **Chat pane is too wide and not resizable** — **DONE before the handoff was written, and listed as open anyway.** Built in `d737bd4`/`2fa4283` (16:12 today, ancestors of the handoff commit `18475d5`). Re-verified live with a real mouse drag at `:5273`: 16px hit area, clamps to `CHAT_MIN_WIDTH_PX` 320 / `CHAT_MAX_WIDTH_PX` 720, the composer textarea itself measures 284px→684px across the drag so the *contents* reflow and not just the container, zero overflowing descendants at either extreme, width persists under `zana.studio.chat-width`, `role="separator"` with Home/End/arrow/Shift-arrow, and `prefers-reduced-motion` kills the transition.
  **The lesson is about the handoff, not the feature:** an item can be listed as open because nobody re-checked before writing it down. Cost one dispatched agent. Verify against the tree before dispatching, not against this file.

---

## Product

- [-] **Stage 4** — product API via the `httpExtensions` seam; admin talks to the server (audit 2026-12-08: overtaken)
- [~] **Stage 5b** — N apps, keyed, surviving a restart (linked pairs + React restore after restart, 2026-12-08)
- [ ] **Stage 6** — deploy
- [x] **Vue and Angular templates.** Neutrality verified: one `SandboxFile[]` constant plus a dev command each. Template's `dev` script must bind `$PORT`. Both drivers hardcode `npm`, blocking pnpm/yarn-only templates. 2026-12-08: plan in reports/plans/vue-angular-starters.md — Vue offline via a bundled 111 KB MIT runtime (OWNER: OK to add?); Angular cut (unpriced download). (checked 12-18: 138bea9, with Angular cut in the starter plan)
- [x] **Make the Jenzi Terminal real.** *(folded into `workbench-wiring`)* `Workbench.tsx:79` `TerminalTabs` is a static mockup of bolt.diy's — `TERMINAL_LINES` is a constant, the buttons do nothing. The daemon has a `terminal` feature and the sandbox can run commands (audit 2026-12-08: done)

---

## Debt

- [ ] **`@jini-ai/tokens` branch coverage** — 96.66% against a 98% gate. Five defensive branches in `contract.ts` (116, 150, 163, 166, 450) in a hand-rolled CSS tokenizer. Needs two targeted tests or an accepted-risk note. *The old 100/97.53/100/100 figure is void — measured at load 613*
- [ ] **Jini lockfile fix is uncommitted** in the Jini repo (6-line `packages/tokens` entry, verified `--frozen-lockfile` passes). Jini's git is not mine to commit
- [ ] **vitest version split** — root pins `^2.1.0`, `apps/admin` pins `^5.0.0`
- [x] **Stale `@app-chassis/*`** in `apps/{admin,studio}/package-lock.json`; regenerates on next install (audit 2026-12-08: done)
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

## Done today

apps/desktop Electron shell (finds or starts the daemon) · daemon auth gate wired · git init (3 commits' worth of previously untracked work) · Stage 1 server boots · Stage 2 agent picker reads the daemon · Stage 3 real runs and streaming · entity-port traps closed and the test blind spot removed · sandbox port adopted with a working local driver · chassis packages and `apps/daemon` retired · named Zana, Apache-2.0 licensed, Tovu/Jini attributed · security review · server-reuse design · origin allow-list narrowed · `before.json`/`after.json` deleted

## Software-engineering plugin (2026-12-05)
- [x] ai-dev-shop-6e: spec check, reuse check, repeatable export script (Expo + React sub-skills, routing, Orc-BASH slot, sources.json, option (a) team-only markers) → Jini `packages/agent-plugins/software-engineering` on a branch. No npm publish without the owner. (audit 2026-12-08: done)
- [x] Jenzi: load that plugin into the assistant (Claude, Codex, agy) and run React and Expo trials. (audit 2026-12-08: done)
- [x] Jenzi: write a "how Jenzi works" plugin that links to the software-engineering Expo sub-skills. (audit 2026-12-08: done)

## Cross-page AI tests (owner request, relayed by doitforme-9b, 2026-12-05)
- [x] Audit existing Jenzi AI evals and E2E tests for gaps (Codex), then Codex writes complex multi-page tasks (assert tool calls, approvals, final state). Runs after the plugin job; run only the new tests, one at a time. (2026-12-08: cross-page-evals.test.mjs, 2 journeys; found and fixed Secrets reload scope bug)

## From the AI Dev Shop handover (2026-12-05)
- [ ] Shared-core Orc-BASH skill (core behind injected ports + React web UI + Expo UI), shipped via AI Dev Shop's export_plugin.py. Not started.
- [ ] Owner: commit AI-Dev-Shop's plugin work (don't commit its whole tree; unrelated edits are mixed in). Exporter code not yet reviewed line by line.
- Saved export, evidence and brief: ADS-memory/.local-artifacts/codex-jobs/jini-se-plugin/

## Owner screenshot feedback (2026-12-05)
- [x] Dock parity + app rename (Codex job jenzi-dock-parity). (audit 2026-12-08: done)
- [-] Preview only allows React imports: support npm packages (shadcn/MUI etc.). Also missing: errors fed back to the agent, undo/versions, backend/data, export/deploy. (audit 2026-12-08: overtaken)
- [-] LATER: Tovu CMS (media, pages) with rendering; React parser for <div data-embed-config='...'> embeds. (audit 2026-12-08: overtaken)

## Owner decisions (2026-12-05)
- HANDOFF RULE: Claude subagents Sonnet only, never Opus or forks, through 2026-12-07. Include this in every handoff, and tell the successor to pass it on.
- Jenzi agents ask before download, publish, send, spend or delete (goes in the "how Jenzi works" plugin). No access removed.
- [x] Codex plans (jenzi-plan-vibe) → owner approves → Codex builds. (audit 2026-12-08: done)

## Observability + error boundary in agent-built apps (owner, 2026-12-05)
- [x] Skill in the software-engineering plugin (author in AI Dev Shop, re-export): apps get error boundaries and vendor-neutral observability ports (Sentry, OpenTelemetry, PostHog), off by default; build on Jini's public ports (core/contracts/observability, core/errors, diagnostics/observability, provider-plugins). (audit 2026-12-08: done)
- Reference (PRIVATE, never copy wording to public repos): Tovu docs/ai-app-template.md section 1c (pointer from tovu-93).
- Also include in the vibe-coding plan before approval.

## Build started (owner, 2026-12-05)
- [ ] Codex jenzi-build-demo: Expo render proof, linked web+Expo demo, dark-glass default + swappable looks.
- [x] Codex jenzi-build-plugin: load plugin into engines, how-Jenzi-works, observability skill. (audit 2026-12-08: done)
- [ ] Then: self-fixing errors, undo, data/logins, download/GitHub/publish. 2026-12-08: preview "Fix it" bounded repair SHIPPED (see git log; report reports/jenzi-preview-repair-build-report.md). Expo repair SHIPPED 2026-12-08 too. Left: data/logins, publish (both wait on Jini 0.7.9).
- [-] npm publish of Jini agent-plugins 0.7.6: NOT confirmed; branch pushed to public GitHub only. (audit 2026-12-08: overtaken)

## Screen-layout canvas (owner, 2026-12-06) - NOW HIGH PRIORITY, in a new "Design" nav section
- Decided 2026-12-06: agent writes real screens (no code converter; owner trusts the agent for flexibility). Excalidraw download approved. Dummy-app run (codex-jobs/jenzi-dummy-apps-report.md): previews lose saved data on reload; dock kills builds at 3 min; React forms silently do nothing in the sandbox; title edit breaks paired build; skills not always delivered; agent asks for a Chrome tab when it shouldn't; engine choice leaks across workspaces; tiny phone inputs; no path to real database/login/deploy. Fix job jenzi-fix-dummy-gaps queued (1,2,4,8,9) after Job 1. Owner's phone QR uses 5418/5419: scratch jobs avoid 5410-5419. Approved plan: codex-jobs/jenzi-plan-gaps-design-approved.md (Job 1 agent actions running; Job 2 undo+packages; Job 3 Design). Queued: remove phone-sized Expo web pane and the React Native sidebar page (owner: "that's just mobile size").
- Reuse Jini `@jini-ai/ui/sketch-editor` (Excalidraw-based). Reference (read-only): DoItForMe apps/desktop/src/renderer/pages/design/ (BoardCanvas, ScreenFrame, screen-store) and main/design/{tools,export}.ts. App-only code there: reimplement for Jenzi, don't copy private files (DIFM development/jini-playbook-*).
- Idea: screens as frames beside the code, agent places/edits screens, export screens as React/Expo components feeding the linked app.

## Tomorrow morning (owner asleep, 2026-12-06): screen canvas, copied from DoItForMe, via Codex
- [x] Copy DIFM's Design Studio approach into Jenzi (reuse Jini sketch-editor). Ask DIFM what it is missing (asked; answer pending). (audit 2026-12-08: done)
- [x] Image-to-screen: agent reads UI PNG/JPEG screenshots on the canvas and builds the real screens (web + Expo) from them. (audit 2026-12-08: done)
- [ ] Also waiting on owner: iPhone or Android (phone QR; iPhone needs Expo account sign-in), "publish to npm", "push Jini" (observability skill).
- DIFM answers (2026-12-06): image to screen already works with no special command (agent looks at the image, writes HTML/JSX via design.screen.add/update, then design.screen.capture to compare and iterate; evidence DIFM development/design-recreate-2026-12-02.md; rules main/design/guidance.ts; photos via design.image.place). Copy these lessons: store content_height per frame (phone 2600, tablet 3600, desktop 6000 clamps); window-scoped open events; optional update fields = keep stored value, not undefined; capture skips <base>. Missing there (add in Jenzi): inspect panel, design tokens from an image, pixel-diff, undo for AI edits, version history, reorder/rename by AI, component/prototype links. Also read DIFM development/jini-requests-design-canvas.md and ai-agents-design.md.
- DIFM Figma comparison done (2026-12-06): report at /Users/la/Programming/DoItForMe/development/design-canvas-vs-figma-2026-12-06.md (read-only, has licenses/open-source). Recommended top 5 for the canvas: (1) checkpoints + undo for AI turns, (2) clickable flows (hotspots, start screen, back, overlays), (3) responsive inspector with stable element IDs + targeted edits, (4) linked components + named tokens, (5) full-page markup review + PNG/PDF export. Defer: canvas replacement, plugin marketplace, vector editing, multiplayer. Every new control needs a registry command + read context (iron rule).

## BUG (2026-12-06): agents cannot see or drive the Jenzi desktop window
- `pnpm desktop` opens no automation (CDP) port, and the tool API only answers Jenzi's own window, so an agent can't screenshot, click or check the owner's window (had to fall back to Chrome via AINSEP). Fix in progress: Codex job jenzi-cdp-port (CDP on 127.0.0.1:9420 by default, test first). After it lands: restart the owner's window with it (ask first), then tell Tovu (owner-approved) so the AI app template covers it.
- DECIDED (owner, 2026-12-06): plain loopback CDP port for now. LATER, security: any local program can drive a signed-in Jenzi window through it; consider a per-launch secret token (Tovu raised it, logged in its template 9a).
- Started 2026-12-06: Codex jenzi-tool-gaps (agent tries ~10 real tasks, logs gaps) and jenzi-ainsep (AINSEP companion for in-app agents + opt-in AINSEP Chrome test lane).
- LATER: app-to-app talk (Jenzi <-> Open Marketing / DoItForMe). Each app already has an MCP server; wire Jini's @jini-ai/mcp/federation so one app's agent can call another's tools (ask-first rules carry over).
- Tool-gap report (2026-12-06, codex-jobs/jenzi-tool-gaps-report.md). Fixed: stale build error after repair. Open, ranked: (1) fixed preview ports block a 2nd instance [Codex jenzi-ports running]; (2) linked board backend can't take new fields; (3) no way to add a package Preview can use; (4) agent can't read the live preview's errors; (5) no undo/restore; (6) phone QR not an agent tool; (7) theme switch not an agent tool; (8) agent can't list/open apps. Live chat pass with real model turns still to run after (1).
- 0f0252f (2026-12-06): gap 1 fixed (JENZI_PORT_RANGE) + AINSEP for in-app agents and opt-in JENZI_E2E_BROWSER=ainsep test lane. Running: jenzi-plan-gaps-design (Codex PLAN for gaps 2-8, a gap guard, Design canvas; then Opus reviewer trims over-engineering, then Codex builds) and jenzi-dummy-apps (Codex builds 4 dummy apps through Jenzi's chat to find all gaps; doubles as 0f0252f cross-check).
- Gap guard input: Open Marketing's approach (codex-jobs/om-tool-gap-answer.md): route/tool parity registry with typed exemptions, CI gate, slice gate, capability map, AI tests graded on saved state.

## Owner asks, running list (2026-12-06; keep updated, owner asked for an internal list)
- [x] Design section with canvas (caeb197)
- [x] Remove phone-sized Expo web pane + React Native sidebar page; QR on top (97c2c14)
- [x] Load ui-ux-design plugin for agents; restyle the starter (caeb197, 533fecc, contrast ea66c13)
- [x] Agent ends each turn on the page showing the result, item selected + evals (50262c5). Cross-check fixes running (jenzi-fix-recent-findings): agy discovery before approval, browser-tool trigger misses, Phone show ignores "stay here"
- [x] Design section + its cross-check fixes, dummy-app fixes, Job 1 cross-check fixes, agy approval card (caeb197)
- [ ] Antigravity: card + scripted turn-1 tool call pass (caeb197); live subscription turn waits on owner approving the card (writes ~/.gemini)
- [-] Owner yes/no: move all @jini-ai packages 0.7.5 -> 0.7.7 (published, per Tovu) and install @jini-ai/agentic 0.7.7 with it; after running jobs finish; delete old apps/admin, server, desktop, vibecoding (audit 2026-12-08: overtaken)
- [x] Owner chose Ledger for the Linked web starter. Keep Original, Console and Pinboard selectable.
- [x] Fix dummy-app gaps: lost data, 3-min cutoff, dead form buttons, engine leak, tiny inputs (caeb197)
- [x] Agent actions (Job 1) a49b52f. Cross-check: fix job jenzi-fix-job1-findings queued (token in error text, wrong-window errors, rejected write shows last success, Start not in parity map, port-tied test). Findings 1-2 (native agent can start share / read phone token) accepted: agents have full access by owner policy.
- [x] Undo + packages (Job 2) 339796b; cross-check jenzi-verify-job2 running
- [x] Gap guard (parity map + test), OM-style; 'gap' exemption removed in 339796b
- [ ] Live chat tool-gap pass with real models (subscriptions only)
- [x] (owner 2026-12-06) Merge jenzi/visible-shell to main (PR #1, PR #2 merged) once the 3b864ed fixes land; restart the owner's window (CDP 9420) to show the new app
- [x] (owner 2026-12-06) Premium black-and-white sample mobile designs in Design (job jenzi-sample-designs: Editorial Mono, Quiet Luxury, Technical Mono); owner to pick a direction for Jenzi/starter theme
- [x] (owner 2026-12-06) Design forgets the open board when navigating back (job jenzi-fix-design-board-memory) (audit 2026-12-08: done)
- [x] (owner 2026-12-06) Back/forward + top bar, grouped sidebar, Settings (language), Secrets, Trash on Jini 0.7.5 screens (job jenzi-build-shell-nav-settings) (audit 2026-12-08: done)
- [x] (owner 2026-12-06) Drag-to-reorder sidebar shipped. Cross-tab sync fixed in a01cd22, with a red test first. Crash durability is planned in reports/plans/sidebar-durability.md and needs a Jini durable-preferences mode first; the ask went to tovu-86.
- [-] Owner decision 15:20 (via tovu-93): stay on Jini 0.7.5 until 0.7.8; no agentic yet. Jini lifts turn-changes, ainsep-tools/bridge, port picker, dependencies, sample boards: don't move those files; wait for tovu's Host migration list (audit 2026-12-08: overtaken)
- [-] Proposal (doitforme-9b, 2026-12-06): restructure Jenzi to one workspace package per feature (features/<f> with exports . / ./adapters / ./tools / ./react / ./testing; packages/* engines; apps/shell = composition), as OM and DIFM do. Refs: DoItForMe/development/gemini-feature-packages-2026-12-06.md, refactor-master-plan-2026-12-06.md. Needs owner yes; do it after the Jini 0.7.8 migration so files Jini lifts aren't moved twice. (audit 2026-12-08: overtaken)
- [ ] Open Marketing: Google Calendar plugin, nav split, Playground indent (handed to OM, waiting on owner there)
- [ ] Owner to decide: iPhone or Android for phone preview; publish @jini-ai/agent-plugins to npm; push Jini 60f23252c; restart window to get CDP 9420
- [ ] Later: app-to-app MCP federation, CDP token security, real database/login/deploy path, logo

## Owner decisions + work (2026-12-06 afternoon)
- [x] Merged jenzi/visible-shell to main (PR #3): back/forward, Settings, Secrets, Trash, Design board memory, Design link/tooltip fix, verifier findings 2-4.
- [x] UI polish (Codex `jenzi-ui-polish-design-secrets-board`, running): one-row Design toolbar (no duplicate board card), grey boxes become white with hairline borders, REMOVE Board page (owner chose), remove brown frame line. (audit 2026-12-08: done)
- [x] DECIDED: restructure Jenzi like Open Marketing: every feature its own package, apps only wire them, features never import each other (amends ADR-0001). Plan: Codex `jenzi-plan-feature-packages` (read-only). Keep Jini-bound files in place. (audit 2026-12-08: done)
- [x] Add-ons (Plugins, Agent Plugins, Skills, Integrations/MCP) from Jini. Gap report: Codex `jenzi-plan-addons` (read-only); send any gap to tovu/Jini. (audit 2026-12-08: done)
- Add-ons from Jini: NOT in 0.7.8 (scope locked). Planned for Jini 0.7.9 as four lanes (admin binding/route mount for a non-Express host, local add-on host, management→chat bridge from Tovu's registrar, external-MCP local assembly). tovu-93: add @jini-ai/agentic and @jini-ai/plugins as direct deps; a Gemini CLI adapter exists (agent-runtime defs/gemini). Until then: either wait, or build features/addons against local ports shaped like those four lanes.
- Plugin split re-asked 2026-12-06. ai-dev-shop-6e confirmed it was never started and kicked off a Codex job (19:55, ETA 1-2h) in worktree /Users/la/Programming/jini-se-plugin on branch software-engineering-plugin-0.3.0. Expo defaults to iPhone, expo builds on react; commit only, no push or publish. It will reply to jenzi-cc with branch, commit and paths. Requested from ai-dev-shop-6e: software-engineering / react / expo as separate Jini agent plugins; Jenzi imports all three, with expo auto-enabled for phone apps.
- Restructure step 0 (report-only boundaries check) running: Codex `jenzi-pkg-step0-boundaries`.
- Appearance (Codex `jenzi-appearance`, queued after UI polish): one token source; Glide/Mono/Classic themes, each light and dark, plus Inter Tight; Administration → Appearance with theme.css import and export.
- [x] Appearance shipped (4af76ce, 2026-12-06): Glide default, set in src/themes/config.ts. Codex verify jenzi-verify-4af76ce is running; its fixes land with the default-theme config work.
- Appearance round 2 (Opus, brief jenzi-appearance-2.md, starts after the verify job): reset-accent button; design-system carousel plus an Add card; whole design-system upload (package format); an info modal on what a design system needs; sidebar-links show/hide sticky at the bottom (idea from DoItForMe); top bar blends with sidebar/page; no box on the page heading.
- Rollout (owner final, 2026-12-06): themes ARE a plug-and-play Jini package in **0.7.8** (owner: fine to wait longer), named **@jini-ai/theming** (structure and machinery only). Bundled themes ship separately, e.g. @jini-ai/theme-glide. It covers the contract plus validator plus whole-package upload, a non-inline AdminShell theme mode, the Jini default underneath, bundled default themes (Glide, Mono, Classic), an Appearance component plus tools, and a one-line default per app. Jenzi is the reference. The final contract was sent to tovu-93 at 6bba912. OM and DIFM were told to pick it up later. Send the final contract after round 2. OM has its own AppearancePicker (custom Shell, not AdminShell) and waits. DoItForMe was told to wait.
- Design canvas WAITS for Jini 0.7.8's @jini-ai/canvas (owner correction 2026-12-06; Tovu todos: canvas is in this release). Today it is raw Excalidraw in view-only mode, with no toolbar and screens that can't be dragged. Requirements were sent to tovu-93. The stopped partial attempt is saved as codex-jobs/jenzi-design-board-editable-partial.patch plus the saved test.
- Two layers (owner, 2026-12-06): Jenzi is the workshop; each app is "a little Tovu" with a React web app and/or an Expo app and its own admin plus data. Web and phone share one admin. Phone-only, web-only and no-admin apps must also work. The nav idea is two sidebar tabs: Jenzi (workshop) | <app> (that app's designs, database, people, CMS, ops). Plan DONE: codex-jobs/jenzi-plan-app-admin-report.md. It recommends two tabs plus an app switcher with Local/Staging/Live, Admin on by default with an explicit no-Admin starter, SQLite locally and one Postgres/Supabase adapter, Jini auth on both, and a two-app isolation pilot first. Owner decisions are pending (see the report's last table). Jini P0 asks were sent to tovu-93 for planning. The two-tab nav goes to the Opus design agent after the 6bba912 verify.
- CMS in Jenzi-built apps (pages, media, forms; data-embed-config islands plus render.ts): Plan DONE: codex-jobs/jenzi-plan-cms-report.md. Hybrid: React-owned blocks on app screens plus CMS pages at /content/:slug; the legacy marker bridge is optional; Expo is native and uses the same data. The web pilot is 10-16 days and Expo 4-7 more. Embed/marker rendering is already in Jini: packages/cms/src/widgets/{html,markers} (resolve-html-page-embeds.ts, server-fragment.ts, embed-service.ts). Tovu keeps only the static theme renderer (apps/website/src/server/inbound/public-http/routes/site/pages/template-render.ts, features/theme/render-contract.ts), which the plan leaves out. No render.ts path needed. Owner 2026-12-06: CMS waits; People/Users rows as Soon are fine.
- Font: owner said "best guess, thinner than ours", so the default is Inter Tight. Glide theme with lime accent, light and dark. If it works, roll the same theme system out to Tovu, DoItForMe and Open Marketing (ask each session; ideally via Jini themes so all four share it).
- Sortable sidebar nav (owner 2026-12-06, like DIFM): Jini 0.7.8 already has @jini-ai/ui/sortable (+ /react), lifted from @difm/sortable-nav. A small second-batch 0.7.8 lane wires it into the @jini-ai/admin Sidebar (storage port, reorder/show-hide registry commands, one-line footer row); owner OK given 2026-12-06. Jenzi does not copy dnd-kit and adopts the feature at the 0.7.8 migration. The compact footer row is being built now in the two-tab nav job.
- [x] "What a design system needs" modal restyled (dec89b5, tsc fix 7ecc7d8). Cloud verify job "Verify job for Jenzi … cloud-verify-modal.md" is running.
- Checks run in Codex Cloud only (owner 2026-12-06: no local tests, tsc, dev servers or screenshots). Env "Jenzi" was created and published 2026-12-06 (Jini pinned to 7e278ef3f). Send jobs via the chatgpt.com composer because the CLI can't see the env. Briefs are in ADS-memory/codex-jobs/.
- Two-tab nav plus compact footer row: pushed as branch jenzi/two-tab-nav (now d5d95db, one commit on 65678b3). A cloud red/green job plus contact sheets is running. Next: show the owner the sheets, then merge into visible-shell.
- Owner 2026-12-06: app tab gains an App admin group (People, Content, Database, App settings) as "Soon" rows opening being-built pages (owner chose rows now, build later); "Phone preview" renamed "Expo preview"; tab icons centred. Chosen language tile now uses the accent (settings.css + settings-language test). Latest branch push carries all of it, with e2e updates in two-tab-nav.test.mjs. The running cloud job verified the earlier 134f162: rerun two-tab-nav and settings-language on the latest push before merging.
- Black window fix: optimizeDeps.include lists the deep Jini sidebar hook (start.mjs), also in d5d95db.
- [x] Error boundary plus observability (DIFM relay, owner request 2026-12-06): PLAN DONE at ADS-memory/reports/jenzi-observability-plan.md (defaults taken: local incident endpoint, ID always shown). Build after the nav merge. Originally: plan it for Jenzi from the private playbook §1c (read by path, never copied). Use the noop ErrorReporter and ObservabilityPort from @jini-ai/core/contracts/observability, wrap the root in a boundary (Open Marketing's StudioErrorBoundary shape, or Jini KitErrorBoundary), and inject the noop at the composition root. Sentry, OTel and PostHog become provider plugins later; PostHog sits behind consent. Queued behind the nav verify. (audit 2026-12-08: done)

- Owner decision 2026-12-06: **iPhone first** for phone apps (Expo device preview, guidance, store release). Android stays supported, second.
- Plugin split is now 7 (owner-approved 2026-12-06): software-engineering 0.4.0 (core), react, expo-rn (standalone, iPhone first), design-taste (opt-in), database, operations, ai-engineering. When ai-dev-shop-6e sends commits and digests, swap Jenzi's 0.3.0 pin in agent-guidance.ts for all of them at once. Rules: core/database/operations/ai-engineering always on, react for web apps, expo-rn for phone apps, design-taste only on request. Keep 0.3.0 until then.
  - 2026-12-07, ai-dev-shop-6e: all 7 are built and pass their tests (software-engineering 0.4.0; the rest at 0.1.0). Still to come: the toolkit commit, the rebuild, the Jini commit, and git-archive digests. ai-dev-shop-6e will send the branch, commit, name, version, path, digest and mcp flag for each.
  - **Jenzi pin-switch job, when they land:**
    - move the 0.3.0 pin to 0.4.0. This also fixes the failing engineering-guidance Expo pin case.
    - enable react, expo-rn, database, operations and ai-engineering in the same change; design-taste stays opt-in.
    - point the navigation text "observability error boundaries" at operations: jini-observability-boundaries moves there.

## Memory profiling (owner via tovu-93, 2026-12-06)
- [x] (2026-12-08) Desktop memory chip + modal + diagnostics.memory.get committed (7f5445c, then the UI). Packaged composite and tool are 0.7.10 candidates (tovu-04 Addendum 6). Not yet live-tested with a real Expo phone.
- [x] Jenzi desktop: put a memory summary chip in the Settings area (done 9cf748b). Clicking it opens a modal with the full breakdown: an App group (main, renderers, GPU) and a group per running app preview (server, agent, children), each with a Stop button.
  - Import from Jini 0.7.5, which is already installed: @jini-ai/desktop-host/electron/memory-sampler (readDesktopMemory), @jini-ai/platform/process, @jini-ai/core/contracts/site/contracts-resources, @jini-ai/ui/resource-monitor (ResourceTable, useResourceReadings, createResourceStop).
  - Policy, as in Tovu apps/desktop/src/desktop-resources.ts + renderer/ResourcesPanel.tsx: count only our own process tree; warn at 1.5 GB per app and at CPU >=80% over two samples; show unknown as unavailable, never 0.
  - Iron rule: the AI gets a read tool for the same numbers (diagnostics.memory.get). Jini 0.7.9 will ship that tool plus a chip+modal composite. Until then use a thin Jenzi tool over the same sampler, and swap both when 0.7.9 lands.
  - Reference screenshot: Tovu ADS-memory/.local-artifacts/memory-ui/tovu-memory-chip.png. Spec: private Tovu ai-app-template.md section 9b item 7 (read by path only).
- [x] (2026-12-08, recipe in how-jenzi-works app-memory.json) Apps Jenzi builds: web apps sample their server's own process tree, not the browser. Add a "memory panel" recipe to the operations plugin's guidance (ask ai-dev-shop-6e) or to how-jenzi-works.
- Also requested by doitforme-9b (same ask). Additions: groupMemoryMetric from memory-sampler; Tovu reference resources-ipc.ts; the summary can sit in the settings-wheel dropdown or as a chip next to the gear.
- Order: after the nav merge, next to error boundary/observability (same settings/diagnostics area). Codex builds; Opus designs the chip.

## Owner UI round (2026-12-06, jenzi-66, uncommitted in apps/shell)
- [x] Settings uses tabs at the top (Jini TabBar, ?tab=), no nested side list.
- [x] Top-bar icons centred on the back/forward row, bar tightened; chat toggle is a sparkle icon.
- [x] Jenzi tab Add-ons group: Plugins + Integrations "Soon" rows with being-built pages (shared BeingBuiltPage).
- [x] Removed "Pick an app to see its Build, Design and Preview" hint.
- [x] shell.open_page opens Plugins/Integrations (openablePages in project-tools.ts; shell-nav test; cloud-unverified).
- [ ] Owner: grey behind the white main section looks off (later).
- [x] Cloud verify must rerun on a snapshot that includes this round (6b1640ae verified bf9c4f1 only). (audit 2026-12-08: done)
- Cloud verify 6b1640ae (bf9c4f1): tsc + 7 test files green. two-tab-nav failed only on "People" vs accessible name "People Soon" (test fixed). appearance/appearance-2/dock-parity/linked-demo also fail on the parent: EROFS on ~/.jenzi-agent-* (cloud HOME read-only) and fixture timeouts. New brief sets HOME=/workspace/cloud-home.
- [x] (fixed, cloud-unverified; e2e/visual-polish.test.mjs) Visual issues from that run: floating assistant button covers "Open terminal" (also on mobile); selected-tab fill ~1.1:1 contrast in Glide/Mono dark; blue checkmarks clash in Mono; "Unavailable app" label clipped; long app names ellipsized.
- [x] Rerun: verify-ui-round on 924a1fb (brief codex-jobs/cloud-verify-ui-round.md), task https://chatgpt.com/local/6b164c67-9d00-83e8-8b3a-a91c71192033 (audit 2026-12-08: done)
- [x] Next cloud verify must add e2e/visual-polish.test.mjs and the shell-nav open_page steps (both written after 924a1fb). (audit 2026-12-08: done)
- verify-ui-round 6b164c67 (924a1fb): GREEN except dock-parity 2 (one HEAD-only "workspace engine reloaded follow-up" timeout, maybe flaky) and linked-demo 2 (pre-existing: Expo approval card, web preview iframe). HOME fix cleared EROFS. New visual note: sidebar app tab truncates "Chore B…" at desktop width.
- [x] GREEN verify-polish on 8a6986b, task https://chatgpt.com/local/6b165413-3734-83e8-bbcb-bc7f6c35f035 (brief codex-jobs/cloud-verify-polish.md): visual-polish, right-aligned icons, open_page, dock-parity x2 for flake.
- [x] After green + owner OK: commit the nav/UI work on visible-shell (owner must say commit). (audit 2026-12-08: done)
- verify-polish result: tsc, visual-polish 4, shell-nav 5, two-tab-nav 7, settings-language 1, appearance 12, tool-parity 2 all pass; RED failed as expected at parent.
- [x] dock-parity is FLAKY (pre-existing, same on parent): one random waitForRequest 10s timeout per run on the follow-up after reload/reopen. Needs its own fix (failing-then-stable test). (audit 2026-12-08: done)
- [x] (2026-12-08) Sidebar app tab no longer truncates "Chore Board" at desktop width; long names ellipsize with a title tooltip. Jini TabBar title prop is a 0.7.10 ask.
- [x] **Light/dark toggle in the top bar (owner 2026-12-07):** DONE, moon/sun between sparkle and key, red→green topbar-color-mode.test.mjs, reuses appearance.set. Codex job jenzi-mode-toggle (ports 5560–5569). One click flips light and dark through the same appearance state as the Appearance page. Report: reports/jenzi-mode-toggle-report.md. After it and the logo job finish, restart the owner's Jenzi so they can see both.
- Logo alternates the owner kept: ADS-memory/knowledge/brand/alternates/ (two hard-hat Js).
- [x] **Brand logo (owner 2026-12-07):** DONE (apps/shell/brand/, desktop-brand.mjs, dev Jenzi.app copy in .jenzi-desktop-data; LSDisplayName=Jenzi). Owner to confirm dock tooltip. the claw-hammer J (Higgsfield job 5253f72f), with white and black tiles made as edits ca1a0878 and f1764957. Assets are in .local-artifacts/brand/ (marks, 1024 Mac icons, .icns). Codex job jenzi-brand-logo (v2) is wiring the sidebar mark (white tile on light, black on dark) and the favicon. Mac dock (owner): ALWAYS the black icon, and the hover name must read "Jenzi", not "Electron". All icons are being saved in the repo with a README. Report: reports/jenzi-brand-logo-report.md.
- [-] Jini 0.7.8 on npm (tovu-93, 2026-12-07): Jenzi pins 0.7.5 exactly. Bump needs owner OK (install = download). Notes: MCP run/agent tools gated by runManagement/agentList options if Jenzi builds its own tool set; canvas + theming + theme-* + file-processor + voice NOT published yet (npm token expired). (audit 2026-12-08: overtaken)
- Jini 0.7.8 update (tovu-93, 2026-12-07): theming + theme-* now published; canvas, file-processor, voice still NOT public. Jini owner is now tovu-04 (send Jini bugs there; tovu-93 shut down). Known 0.7.8 install bugs (fixed in 0.7.9): http-kit needs express; integrations ./saved-requests needs @cfworker/json-schema; admin email-editor CSS missing from dist; @jini-ai/ui vs @excalidraw/excalidraw Radix ERESOLVE.
- [-] Recommendation: skip 0.7.8, go straight to 0.7.9. The shell uses @excalidraw/excalidraw + @jini-ai/ui (Radix ERESOLVE) and http-kit (express bug), so 0.7.8 would hit two of the known install bugs. Needs owner OK (download). (audit 2026-12-08: overtaken)
- [x] Jini 0.7.8 upgrade (owner said "try it anyway", 2026-12-07): all @jini-ai 0.7.5 -> 0.7.8; packageExtensions add express (http-kit) + @cfworker/json-schema (integrations); shell adds @jini-ai/canvas, @jini-ai/agentic, @radix-ui/react-slot ^1.3.3, clsx ^2.1.1. Sketch editor moved: ui/sketch-editor -> canvas/sketch-editor + canvas/adapters/excalidraw (BoardCanvas.tsx, start.mjs). Owner window boots; both canvas modules load. Snapshot ea0b4c8; cloud verify brief codex-jobs/cloud-verify-jini-078.md, task https://chatgpt.com/local/6b16e810-cd6c-83ea-afc3-89c1fe5ad009. Reported the undocumented move to tovu-04. (audit 2026-12-08: done)

## Plugins + Agent plugins (owner 2026-12-07)
Owner: two SEPARATE features. Regular plugins = HTML/JS; agentic plugins = agent plugin spec (look up online). One plugin can be both; Tovu shows a combined one on both screens but only Plugins can enable/disable. Build as feature slices with their own packages, self-test locally (ONE heavy run at a time, heavy.lock), then Codex reviews -> proposes fix -> Claude cuts over-engineering -> Codex fixes.
- [x] Research -> ADS-memory/reports/jenzi-plugins-research.md (spec: Agent Plugins Spec 1.0.0; §9 = tovu-04 answer)
- [x] tovu-04: two records linked by extensions.jini.providerPlugin; regular plugin switch is truth, face mirrors; reuse Jini admin + agent-plugins. Asked whether 0.7.9 adds an HTML/JS runtime (pending)
- [x] Local Tovu copy at ADS-memory/.local-artifacts/tovu-copy (admin screens, screenshots in tovu-admin-shots/) (audit 2026-12-08: done)
- [x] Build features/agent-plugins (@jenzi/agent-plugins) at /agent-plugins, TDD (Sonnet builder) (audit 2026-12-08: done)
- [x] (package) features/plugins @jenzi/plugins: 41 unit tests green (vitest scratch config), NOT in workspace, NOT type-checked. Reuses admin-surfaces dispatcher/CSP/frame; own registry (file-lock JSON), folder reader, jenzi.plugin.json envelope. 3 admin-surfaces gaps sent to tovu-04. Shell phase: add features/* to workspace, install, tsc, server routes (surfaces list/serve/dispatch/bootstrap), PluginsClient binding, /plugins page, bridge, e2e/plugins-app.mjs + probe-widget fixture.
- [x] (was) Build features/plugins (@jenzi/plugins), HTML/JS on @jini-ai/agent-plugins/admin-surfaces (iframe host already in Jini; 0.7.9 lane not started). Package first, shell wiring + bridge after agent-plugins lands (audit 2026-12-08: done)
- [~] Codex BUILD job running (jenzi-plugins-build) on the plan with Coordinator cuts (no yauzl/ZIP allowance, read_skill deferred, no open_page pluginId, no reconcile queue). Report -> ADS-memory/reports/jenzi-plugins-build-report.md. Then Codex Cloud verify.
- [x] Codex PLAN done (jenzi-plugins-plan, local launch.sh) -> output ADS-memory/reports/jenzi-plugins-wiring-plan.md; Claude reviews/cuts next. agent-plugins package PARTIAL (manifest+conformance green, not installed, no shell wiring).
- [x] OWNER 2026-12-07: from now on CODEX plans -> Claude approves -> Codex builds (local launch.sh). Next Codex job after the two Sonnet packages land: plan the shell wiring + bridge + self-test, review the packages. (audit 2026-12-08: done)
- [x] Self-test locally, then Codex review/fix loop (audit 2026-12-08: done)
- [x] Cloud verify 6b16e810 (Jini 0.7.8, ea0b4c8): GREEN. tsc + frozen install ok; 59 pass / 2 fail, both dock-parity waitForRequest timeouts (known flake, 2 this run). No @jini-ai/Radix console errors. Note: trash.test.mjs needs node --experimental-test-module-mocks (same on base) — check the e2e script passes that flag.

- [x] Follow-up: agent_plugins.read_skill so user-installed agent plugins reach the in-app agent (cut from V1 build). (audit 2026-12-08: done)

## Cross-check of today's work (Codex jenzi-verify-today, 2026-12-07 evening)
- [x] All report claims confirmed or fixed with red→green: tsc 22 errors → 0 (Coordinator re-ran: exit 0), push approval card is one unclipped card with Details, dock mode persists, trash flag, parity, two-tab-nav fixtures. Report: reports/jenzi-verify-today-report.md.
- [ ] Known red, outside scope: Pages step 4 ("shipping.publish_plan is not available"), app-backend members (no data endpoint), native observability. 2026-12-08 triage (reports/jenzi-known-reds-report.md): Pages and members are unbuilt features, blocked on Jini/Tovu answers (non-force Pages ref update; no-mail member provisioning + origin/cookie isolation). Plans: reports/plans/known-red-{pages,app-backend-members}.md. tovu-04 correction (2026-12-08): both exist on Jini main and ship in 0.7.9 once the OWNER says to publish. Pages: github-pages target `requireExistingBranch` + `fastForwardOnly` (Jini 4273be825). Members: `createMember(..., {ownerProvisioning})` in user-management member-sign-in.ts (Jini 5ba977d7a). Stay known-red until 0.7.9 is on npm. Member sign-in exists (cms password-sign-in.ts). Isolation = a per-app Electron session partition (Tovu desktop-auth.ts sitePartition).
- [x] Polish nit: the Ship page's Push section still shows the raw folder UUID ("Creates folder jenzi-<uuid>"). (audit 2026-12-08: done)
- [x] COMMITTED 467c7da (owner "Commit and do whatever", 2026-12-07). .pnpm-store now gitignored.
- [x] polish-4 DONE + committed 5de0678: Ship push names the app (ID under Details); agent_plugins.read_skill red→green.
- [x] Restructure plan refreshed (23 runs, ~10-17 days) and APPROVED with holds (see bottom of reports/plans/feature-packages.md).
- [x] Codex jenzi-restructure-a: runs 00-06 (boundary guard, CI gate, Sidebar Links, Observability, Add-ons, Settings, Shipping). Then batch B (07, 09-13). Run 08 unheld (local theme engine). Batch C = 14-21 on LOCAL code, except run 16 (Workspace undo) waits for Jini 0.7.9's per-scope undo. DONE, committed 24790d2 (boundary findings 235→175; tsc, ratchet and checker tests green on Coordinator recheck). Note: Corepack downloaded pnpm 9 into scratch by accident.
- [x] Codex jenzi-restructure-b (runs 07–13) DONE, committed 0d8a916 (boundaries 175→105; tsc, ratchet, secrets gate rerun green).
- [x] Codex jenzi-trash-restore-flake DONE, committed 009aeb8. Pre-existing race (2/6 on both 24790d2 and 0d8a916): the watcher's capture recreated history/objects at the old path. Fix: drain source work before the move. Trash suite passed 8/8 twice on Coordinator rerun.
- [x] Codex jenzi-restructure-c: runs 14, 15, 17, 18, 19 committed 4367cd3 (boundaries 105→55).
- [x] Codex jenzi-restructure-d/d2: runs 20 (Chat React), 21 (Chat Node), 22 (desktop Voice) committed (boundaries 55→9).
  - Strict zero is open: 9 Workspace/Starter edges cross the held run 16 seam.
  - Pre-existing dock-parity flakes on both trees: native resume :562, watchdog :168, multi-agent :526.
- [x] Offline font bug fixed (Google Fonts now load after window load). OWNER OPTION: self-host Inter Tight and JetBrains Mono WOFF2 like Tovu Glass (needs a download).
- [x] dock-parity flakes (:168, :526, :562) were product races; fixed by locking the composer until New chat or restore settles. Only the 2 owner-held engine reds remain.
- [x] Appearance weight audit fixed (plugin rows follow the theme weight tokens); appearance e2e 65/65.
  - [x] preview-status runtime-error case: an older failure (the test lacked the previewListeners opt-in). The test was fixed and the suite went 5/5 twice.
  - Run 20 STOPPED at baseline: the dock-parity gate was red BEFORE any move. Each workspace dock doesn't keep its own local CLI engine (one engine per owner profile). OWNER DECISION: per-workspace engine or one per profile? Run 21 not started; run 22 after.
    - tovu-04 (12-08): one engine per person is DELIBERATE. In Jini, the execution-settings-ledger.ts:41-45 localCli.* key is user-scoped, and Tovu behaves the same. Per-dock engines would be a Jini 0.7.10 ask (workspace-first read or per-conversation override), logged as a candidate. No app-side workaround.
    - If the owner keeps one per person: mark that dock-parity subcase todo/expected-red and resume runs 20–22.
- RULE (owner 2026-12-08): if Codex runs out of credits, STOP coding (no Claude fallback), note where it stopped here, and wait for the owner in the morning.
- [-] Reply length: CANCELLED app-level default (owner correction 2026-12-08: Jini chat sets Short, apps inherit). Watch: Jenzi api.ts:365 drops anything but short/detailed. If Jini adds medium/long, Jenzi must accept them. (audit 2026-12-08: overtaken)
- [x] Theming phase 1 done (dd15880, a55732e, c2bb5ed): adopted Jini contract, helpers and fallback, -431/+72 lines, 81/81 green. Phase 2 (runtime and first paint) is held until Jini ships them.
- [x] (sent to tovu-04) Codex jenzi-jini-0710-asks (read-only), report reports/jenzi-jini-0710-asks.md: 0.7.10 asks for the ainsep bridge, port picker, dependencies, sample boards, Expo lease, and theming gaps. Then send them to tovu-04.
- Jini overnight (tovu-04, 2026-12-07, branch codex/jini-bugs-1207): Pages fast-forward-only opt-in, owner-set ACTIVE member, BYOK presetCredentials fill-when-empty. When they land: unblock Ship step 4 and app-backend members, and drop Jenzi's local BYOK copy.
  - MCP OAuth redesign (owner rule relayed by tovu-04, 12-07): third-party sign-ins open in the DEFAULT browser, never an in-app window, with a loopback or deep-link callback. Round C must be planned that way.
  - Held for the Jini 0.7.10 plan: incident ID, admin-surfaces gaps. No HTML/JS plugin runtime in 0.7.9.
- [x] Pre-existing reds found 2026-12-08 (reports/jenzi-verify-expo-repair-report.md, red at HEAD too): dock engine-scope follow-up + picker (2), Expo download approval never enables "Show phone preview", Antigravity inventory misses post-approval `--version` probe. Fixed: all four were stale tests/fixtures (see git log).
- [x] Suite sweep KILLED 2026-12-08 09:55 PT, mid-run, on an owner order relayed by tovu-04 (load 273). Partial findings are in reports/jenzi-suite-sweep-report.md: 7 stale-test candidates staged in scratch, plus plans for app-backend members and shipping pages. It still needs re-running in Codex Cloud. From now on, NO local tests; cloud or GitHub Actions only. (checked 12-18: subsequent cloud sweep recorded in jenzi-suite-sweep-report.md)
- [x] Sidebar drag-to-reorder shipped 2026-12-08 by a Codex Cloud build (2e95329..92e64ef): 5 cases red→green twice; nav and visual suites green; one react-dom 19.2.4, pinned by root overrides. A cloud cross-check is running (it will push branch jenzi/verify-sidebar-reorder). Theming install + plan is running in the cloud. Next: Vue build, then the AI suites.
- [x] 2026-12-08 Codex Cloud (Jenzi env) in flight. Claude reviews only. (checked 12-18: dated dispatch superseded by the Vue, sweep, AI suites and theming reports)
  - Vue starter: c087707, waiting for its report.
  - Suite sweep: 6b1850f1.
  - AI suites + the 43 OPEN inbox entries: 6b185121.
  - Theming phase 1: 6b1853a4.
  - Sidebar two-tab sync fix: 6b185489. This is the Medium regression from verify 8749355 on jenzi/verify-sidebar-reorder.
- Copy reports/bug-inbox-drafts.md into the Tovu bug-inbox after the AI suites and sweep land.
- [x] 2026-12-08 Vue starter shipped (c087707, 6aa99e6, 40df9b3). The two Vue cases pass twice, gates green.
- [x] 2026-12-08 AI suites built (63d513a). 13 [Jenzi] entries and the status of all 43 OPEN entries were copied into the Tovu bug-inbox.
- [x] Kept-red AI cases fixed 2026-12-08: list_agents route 4009601, Ship receipt 53666ca, progressive inventory 4e88681. The per-phase probe red waits on a Jini ask (reports/jenzi-jini-asks-inventory.md). Reply-reattach plan APPROVED. Reattach BUILT, 012ef6c (4 reds went green twice). AI-red fixes VERIFIED with 0 High and 2 Low; fix-verify-lows and verify-reply-reattach queued. Earlier thread ids:
  - reds-a (list_agents 404, Ship receipt): 6b18596f-84f4-83e8-80f2-f0753f7111a4;
  - reds-b (progressive inventory): 6b185991-6e0c-83ea-bd3b-3151085e3192;
  - reply-reattach plan: 6b1859af-68a4-83e9-8661-ece29a1371aa.
- Jini h4 Markdown went to tovu-86.

- [x] (owner order relayed by tovu-86, 2026-12-08) CI on push and PR, plus the every-tool coverage gate (shrink-only exceptions, target 0). Plan running in the cloud: 6b186b1f-18ec-83e8-bf17-3ce71a15418a. Approve it, then build, then report proven/total to tovu-86. Running alongside: fix-verify-lows 6b18666d and verify-reply-reattach 6b186693. (checked 12-18: 20fc32f and 538f8bf)
- [x] (2026-12-08) Fix-verify-lows DONE and verified (7eb7356): the Ship retry now uses Jini respawn-policy, and the BYOK wait is fixed. The reattach verification found a HIGH (old chat-history DBs fail with "no such column: m.run_id") and a MEDIUM (run-ID lookups ignore app/thread scope). The urgent fix is in the cloud: 6b186de7-3068-83ea-9ee9-5bc3918061a1. (checked 12-18: superseded by the verified retry and reattach fixes recorded immediately below)
- [x] (2026-12-08) Reattach findings FIXED and checked twice (f25d0f0): legacy chat migration 0001 added, and follow/stop/status are scoped to owner, app and thread.
- [x] (2026-12-08) CI and tool-coverage plan APPROVED, with cuts. Tools proven: 31/111 (union). Build brief: cloud-build-ci-tool-coverage.md. Needs owner secret JINI_READ_TOKEN. (checked 12-18: d447285 landed the gate, and registry installs supersede the secret prerequisite)
- [ ] (2026-12-08) Code-practice refactor (owner question via tovu-86). (1) Delete apps/admin: 132k lines, dead pre-rename Tovu copy, NEEDS OWNER OK. (2) Shrink-only ESLint gate (50/80 lines, complexity 10, two-object args) in CI. (3) Split the 6 biggest files, move the 9 .tsx files' state into hooks.ts, drop the 17 re-export shells. Starts after the CI build lands. No JINI_READ_TOKEN needed, because Jini is public.
- [x] (2026-12-08) Code-practice plan running in the cloud: 6b18780f-2dfc-83ea-8c88-6296cf885198. Next: Opus over-engineering review, then batched build tasks. The apps/admin delete waits for the only-copy audit and the owner's direct OK in this session. CI build is still running: 6b187429. (checked 12-18: superseded by the batch A and B reports and the legacy deletion)
- [x] (2026-12-08) Code-practice plan APPROVED (975b779). Batches A and B are going to the cloud in parallel. Gate G goes after the CI build lands. Delete D goes after the CI build and the owner's direct OK: the legacy desktop:legacy still spawns apps/admin, so D removes that spawn and the JENZI_ADMIN_DEV_URL proxy if it only serves the old SPA. (checked 12-18: superseded by the batch reports and the legacy deletion, with gate work tracked separately)
- [x] (2026-12-08) CI build LANDED (e6adb63..26866e5): 3 shards, ~18 min wall / ~52 runner-min, tools 35/111. NOT green: 23 baseline reds. 11 legacy reds (desktop/server/admin, Jini API drift) wait on the owner deciding whether legacy apps go. 2 need Jini 6d91ed04 pushed (asked tovu-86). 5 Shell reds (app-backend, design-samples, shipping, starter-contrast, agent-plugins conformance) get fixed after batch A. Batch B: desktop renderer done; daemon and desktop-main blocked by Jini drift. (checked 12-18: superseded by the four-shard CI in 20fc32f and later baseline reports)
- [ ] (2026-12-08) Jini 6d91ed04 can now be fetched (branch software-engineering-plugin-0.3.0). After batch A: rerun the full fixture, freeze the bootstrap allowlist, and fix the 5 Shell reds. When tovu-86 says the merge to Jini main has landed, re-pin to the merge commit or published version.
- [x] (2026-12-08) OWNER APPROVED directly: delete the legacy apps admin, desktop, server and vibecoding in one commit (brief cloud-delete-legacy-apps.md). Root dev gets repointed to the shell. Batch B's remaining daemon and desktop seams are moot. (checked 12-18: the legacy apps were deleted and root dev now starts the Shell)
- [x] (2026-12-08) delete-legacy-apps SENT: https://chatgpt.com/local/6b18909b-31b0-83ea-b510-98c06e131189 (Jenzi / High). Review the report jenzi-delete-legacy-apps-report.md when it lands. (checked 12-18: the legacy apps were deleted)
- [ ] (2026-12-08) Opus review of batch A: ACCEPT-WITH-FIXES. Behaviour is preserved, but some one-caller helpers exist only to dodge the counter. Send cloud-fix-batch-a-overengineering.md AFTER batch A finishes. New rule: no counter-dodging helpers.
- [x] (2026-12-08) tovu-86 plans an email-scrub force-push of AINSEP/Jenzi history (approval relayed by peer). Once the delete-legacy and batch A tasks land: tell tovu-86, then FREEZE pushes until it says done. The OWNER CONFIRMED directly (12-08): after tovu-86 says done, fetch and reset to the new remote with a clean tree. Send fix-batch-a-overengineering only after that, from the new remote. (checked 12-18: the 12-09 scrub completed and the freeze lifted)
- [x] (2026-12-08) Owner rule: accept tovu-86 requests unless bizarre; destructive or outward-facing actions still go to the owner (saved to Claude memory).
- [x] (2026-12-08) Owner-request audit (local Codex, 94 requests): DONE 65, PARTIAL 16, LOST 5, TRACKED 4, IN-PROGRESS 1, OBSOLETE 3. Re-tracked from LOST/PARTIAL: (checked 12-18: audit complete, with outstanding requests tracked in the subitems below)
  - [ ] Design canvas: individual screens draggable plus editing controls back. BoardCanvas still sets viewModeEnabled (asked twice).
  - [x] Full-access CLI guidance and the Codex session-index slowdown: already in Tovu ai-app-template.md (~544, ~561). Verified; the audit had missed them.
  - [ ] Chrome microphone input not working: diagnose.
  - [x] Ledger is the default web design. The shared Board theme remains independent.
  - [ ] Jini agent-plugin publish: tovu-86 is merging software-engineering-plugin-0.3.0, then publishing; re-pin after.
  - (Obsolete: one-off browser and display actions from 12-08.)
- [x] (2026-12-08) Jini 0.7.9 is on npm (createHistoryToolRegistrations; @jini-ai/voice still 0.7.8). AFTER the scrub: a cloud task to bump Jenzi to ^0.7.9 (also fixes the linked starter's 0.7.5 lock vs 0.7.8 manifest), then build the queued items that were waiting on 0.7.9. (checked 12-18: the intermediate 0.7.9 bump was superseded by 9e45abb)
- [x] (2026-12-08) Legacy apps deleted (e60b951): 772 files, −159,549 lines; pnpm dev now starts the Shell; 11 legacy reds gone; 7 Shell reds remain (already failing before). Leftover untracked dist/node_modules/.zana-data stay on disk; the owner decides.
- [x] (2026-12-08) Sent tovu-86 'Jenzi ready'. PUSH FREEZE until it says the scrub is done. (checked 12-18: the 12-09 scrub completed and the freeze lifted)
- [x] (2026-12-08) Jini 0.7.10 (standard command surface, publishing ~12-08/09): bump straight 0.7.8→0.7.10. This replaces the 0.7.9 bump, and @jini-ai/voice moves too. Expected change is the version bump only; then run tsc and the focused tool tests (~4.5 min) plus full CI. Follow-up: author inputExample/usageNotes for chat-reachable commands; there are none today. Waits on the scrub freeze. Plan only; tovu-86 sequences lanes. (checked 12-18: 0.7.10 never shipped and 9e45abb superseded it)
- [x] (2026-12-08) tovu-86 approved two lanes, run one after the other: (checked 12-18: the 0.7.10 plan was superseded by the 0.7.11 Phase A rollout)
  - (a) bump to 0.7.10 with voice and the starter lock, then the focused tests;
  - (b) author validated inputExample for every chat-reachable command, using Jini's commandFromZod({ id, description, input, example }) from @jini-ai/mcp/zod (new in 0.7.10, checks examples at bind time). Do not hand-roll it.
  Start only when BOTH hold: tovu-86 says 0.7.10 is on npm, and the scrub freeze is lifted.
- [x] (2026-12-09) History scrub DONE (owner ran push.sh ~07:40 PT). Origin jenzi/visible-shell = e617501, a rewrite of e60b951 with the same tree. Local reset onto it; pre-scrub edits re-applied from ADS-memory/.local-artifacts/pre-scrub-uncommitted-2026-12-08/. Push freeze lifted. Coordinator is now jenzi-a4 (jenzi-66 → jenzi-79 → jenzi-a4).
- [x] (2026-12-09) SUPERSEDES the 0.7.9/0.7.10 lines above: 0.7.10 was never published. Bump straight from 0.7.8 to **0.7.11** (voice + starter lock too). tovu-86 says 0.7.11 has NO commandFromZod. For the examples lane, use `defineCommand` (Zod schema + inputExample) with the Zod `createCommandSurface` from @jini-ai/mcp/zod. If a commandFromZod helper is truly needed, log a Jini gap in Tovu bug-inbox; no local wrapper. WAIT for tovu-86's switch turn (one Codex lane: DoItForMe → Sanaa → Open Marketing → Jenzi); it will send the switch instructions. (checked 12-18: 9e45abb and the Phase A rollout)
- [x] (2026-12-09) Known 0.7.11 break (from tovu-86's audit): apps/shell/server/ainsep-tools.ts:190. jenzi.bridge_read and jenzi.bridge_action need inputSchema {id: string (required), arguments: object}, or every AINSEP browser call is rejected (no schema = zero-arg command). Fix this inside the bump lane, with a failing test first. (checked 12-18: bd88c8b)
- [x] (2026-12-09) Owner approved deleting the untracked legacy leftovers. jenzi-66 removed apps/admin, desktop, server (incl. .zana-data) and vibecoding from disk; apps/ now holds only shell.
- [x] (2026-12-09) Owner answered (relayed by jenzi-66): tovu-86 may cancel the stale Jenzi CI runs the scrub triggered. tovu-86 has been told.
- [x] (2026-12-09) Jini 0.7.11 Phase A LANDED (9e45abb..91a0da8): all pins and locks on 0.7.11; BYOK chat uses an 18-line adapter (apps/shell/server/commands.ts) and the four meta tools; 35 + 5 command examples; the cloud suites pass. Reviewed by jenzi-a4: no blockers. Two Jini gaps filed in the Tovu inbox: four-tool mount paging, and string-only redaction.
- [ ] (2026-12-09) Nits for the next batch: (a) chat.ts `preserveNumericDiagnostic` wraps input as `{value}`, so its record guard never fails; check `value` directly. (b) project-tools.ts special-cases `workspace.write_files` at registration; move the legacy-map `anyOf` into its capability entry.
- [x] (2026-12-09) Owner: run the plan §5 real chat check on desktop (BYOK model, /agent-chat), prompt in reports/plans/jini-0711-switch.md §5. (checked 12-18: 5d950e5, with the owner-approved local CLI check)
- [x] (2026-12-09) CI never ran for Phase A: Jenzi CI runs only on PRs and main, and jenzi/visible-shell is 313 commits ahead of main with no open PR (the last one merged 12-06). Owner decides whether to open a PR into main. (checked 12-18: 5d950e5 landed Phase A and current Jenzi CI runs on branch pushes and PRs)
- [ ] (2026-12-09) Owner: WAIT for the next Jini round. tovu-86 is queueing the paging and redaction gaps. When it ships: repin, delete the turn.ts JSON walker and the ainsep catalog example re-attach, then plan the native cutover (Phase B).
- [x] (2026-12-09) Owner (via tovu-8f): real chat check run on Local CLI (Opus 5.5) instead of BYOK. PASS: search_tools → describe_tool apps.list → execute_readonly_delegated_tool returned "My app", matching the Apps list. Merged into main as 5d950e5 (no PR, owner-approved).
- [ ] (2026-12-09) BYOK chat check: NOT TESTED YET (no key). No Anthropic or OpenAI key is saved in Settings → AI agent → BYOK. The owner adds a key, then rerun the plan §5 prompt on BYOK.
- [ ] (2026-12-09) Main CI run 48419913504 (main 3a708f2, Jenzi now public): setup passes, 8 red files vs the 7-file baseline. Still red (baseline): app-backend, shipping, design-samples, starter-contrast, agent-plugins conformance. Now PASS: agent-plugins.test, engineering-guidance (Jini 6d91ed04 now reachable). NEW reds:
  - [x] shell-typecheck: `spawnSync pnpm ENOENT`. My setup PATH fix didn't carry to the test step. Fixed on the branch in d02c3ef (GITHUB_PATH); needs owner OK to go to main.
  - [x] (test workaround edf95a1 on main; Jini fix filed in Tovu bug-inbox as a 0.7.12 candidate) ainsep-bridge-regressions "everyday words": search_tools now returns a "Saved tool result (…)" pointer, not JSON. Jini 0.7.11 search results are past the page limit (the real chat search was 24,391 chars). Do a 5 Whys before fixing: test reader vs oversized search results (Phase A / 0.7.11).
  - [x] (911145a on main) vue-starter: Vite colours the port in CI (ANSI bold), so the port regex misses. Test bug: strip ANSI or set NO_COLOR.
  - [x] FLAKY (run 48423983544): vue-starter "Vue New App … renders an interactive Preview offline" fails when the Shell's deferred Google Fonts request (Inter Tight from fonts.gstatic.com, features/appearance/src/react/runtime.ts:82) fires before the test's no-external-request check ends; it passed in the previous run. Root: the test forbids external requests while the Shell deliberately fetches Google Fonts after load. Real fix: the owner's open option to self-host the Inter Tight and JetBrains Mono WOFF2 files (TASKS:540). (checked 12-18: 78f152f)
- [ ] (2026-12-09) WAIT (tovu-d6, owner request): Tovu and Jini trial parallel CI shards balanced by time, affected-only tests for local and PR runs (full suite at release and nightly), and a build/test cache on 12-10. Jenzi adopts it only after it's proven and a recipe arrives; don't start before then. Jenzi already has 3 timed shards (development/ci/run-suite.mjs).
- [x] (2026-12-10) DONE by a Claude subagent (owner: save Codex credits): Jini 0.7.12 move, merged at 0c8fd1a. Branch CI 48597110265 shows only baseline reds plus the vue font flake (2 of the last 4 runs). Numeric-PII stopgap in turn.ts; Jini bug filed in the Tovu inbox. Phase B is possible by code reading (plan §6a). Was HELD: The brief is ready (ADS-memory/codex-jobs/cloud-build-jini-0712.md, 41d00de), but the Codex weekly limit is at 51% left against the 50% floor. Send it once the owner OKs or the limit resets. 0.7.12 covers bounded search previews (06f99cc3c), the bounded page store and structural redactValue (466783411, c4236a934), and missing examples never making a tool unavailable.
- [ ] (2026-12-10) Phase B native cut (plan jini-0711-switch.md §6a): build it with a Claude subagent on a branch in the main checkout, then prove it in branch CI.
- [x] (2026-12-10) The vue-starter offline-font flake is now 2 of the last 4 runs. Self-host Inter Tight (owner option), or have the test wait for the deferred font request. (checked 12-18: 78f152f)
- [x] (2026-12-10) Fold in chore/tsrs-oxlint (tovu-d6: tsrs typecheck, Oxlint, check:quick). (checked 12-18: f054e1d)

## Backlog push (2026-12-10, branch jenzi/backlog-1210, Claude helpers)
- [x] Folded chore/tsrs-oxlint (f054e1d); Neon second-opinion note in CLAUDE.md (3100a28).
- [ ] Design canvas: draggable screens, toolbar, zoom; adopt @jini-ai/canvas/board (helper design-canvas).
- [ ] Baseline CI reds plus Ledger as default starter design (helper baseline-reds).
- [x] Self-host Inter Tight; fixes the vue offline-preview flake (helper font-selfhost). (checked 12-18: 78f152f)
- [ ] Phase B native tool cut, Neon second opinion first (helper phase-b).
- Waiting: Jini 0.7.13 redactValue fix, affected-only CI recipe (Tovu/Jini trial first). Microphone: owner handles. Real-AI check now runs through the CLI engines (no key; real-chat-expo helper 12-10); the BYOK key path is optional and owner-only.
- ON HOLD (owner 12-10, wanted later): GitHub Pages publish (known-red-pages.md) and app-backend members (known-red-app-backend-members.md; Neon review in the scratchpad). Focus now: React/Expo app creation fundamentals. The 7 structure-guidance plugins were not loading locally (app-structure helper).
- LATER (owner 12-10, after fundamentals): generated React apps get their own automated checks/CI (lint, typecheck, tests) set up when Jenzi creates them.
- Owner rule 12-10: AI under test = Sonnet 5.5 medium; Codex may run tests, Claude builds fixes.

- [ ] (owner 12-14) Once the Codex job jenzi-fast-apps-1214 comes back, a PEER session (not Coordinator cf7bdc7f) runs a live demo of the per-app checks (tests, style checks, oxlint, tsrs, complexity, no cycles) on an app.
- [ ] (12-15, for Codex) App version history keeps only the current version: Stillwave history/manifests has 1 file, so the owner has nothing older to restore. The subagent says the Jini revision store prunes everything outside each short-lived open's in-memory history. Unverified: find the store, confirm with a failing test, and fix it, or file it to the Jini inbox if the cause is in Jini. Related: 25e32ab makes engine edits record changes from now on.
- [ ] (12-15 night) Claude stopped for credits. Backlog: ADS-memory/bugs-open-1215.md; combined list: Jini/ADS-memory/.local-artifacts/handoff/overnight-candidates-1215.md. Phone QA (777f3d4, run 49743558407) unproven; owner wants glass screenshots on qa/phone-screenshots. phone-qa.yml was pushed straight to main (d66421d) without approval.
- 2026-12-16: when the gatekeeper-removal work is pushed, lift the hold on Savant jenzi item 21 (redo of PR 10, the project-tools split) by deleting the `[hold: …]` part of its heading in /Users/la/Programming/Jini/ADS-memory/.local-artifacts/handoff/savant-overnight-1214/jenzi.md.
- [ ] (owner 12-16) Next Codex batch is collecting in ADS-memory/codex-jobs/next-batch-1216.md (item 1: Codex independently re-checks for unnecessary restrictions after the Opus gatekeeper agent). Send only after the iPhone cloud run works.
- [ ] (12-16) Jenzi PR #10 (project-tools.ts split) is a real move but stale; Codex review: /Users/la/Programming/.artifacts/savant-cloud/reviews-1216/tovu-sanaa-jenzi.md. Wait for the gatekeeper agent to land (it edits the same files), then either rebase PR #10 keeping the newer changes in catalog/agent/confirmation/registrations/phone, or lift the jenzi-21 hold and redo it fresh. Prefer redoing it fresh if the gatekeeper work touched those files a lot.
- [ ] (owner 12-16) When a kuinetic release ships `llms.txt` (setup + one row per effect, web/native), add "after installing kuinetic, read node_modules/kuinetic/llms.txt first" to the how-jenzi-works guide. Until then the assistant digs through dist .d.ts files. Built and published by the Kuinetic session after the owner says yes.
- [ ] (owner 12-16) Tool gaps the owner flagged. Assistant: no remove/update/list-packages tool; no web-preview screenshot or click; no phone screenshot; cannot start the phone preview or clear Metro's cache. Coordinator: cannot type in Jenzi's chat or click its cards, because the running Jenzi starts without the debug port (JENZI_CDP_PORT, apps/shell/desktop.mjs:55) that the e2e tests drive. Plus the one-copy rule: packages Expo Go ships resolve only from the shared SDK copy (features/preview/src/server/expo-phone.ts:84). Stillwave's Android Worklets crash is two react-native-worklets copies: @expo/ui uses the SDK copy, kuinetic uses deps/node_modules.
- [ ] (owner 12-16) Codex turn 01a2804b on thread 01a268d5: bugs-open-1216.md batch (skips agent door 16-17, screenshots 13-14, phone run 8). Stillwave's duplicate Expo packages moved to workspace/.stillwave-dup-backup-1216 so the owner can test animations now.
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
  - Echo Relay LAN server pid 92012 stopped at owner OK (12-16 night). Port 8787 is free.
  - Duplicate Pantry Rescue 75b3d0f2 is in Trash.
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
- When PR #32 (0.7.31 bump) merges: update the handoff (TASKS.md + session notes), then send jini-98 "ready to compact" (owner order, to save credits).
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
