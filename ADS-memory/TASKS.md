# Jenzi — task list

Working list, kept current by the coordinator session. Committed so it survives
any session ending. Last updated: 2026-12-04.

Ports: studio `:5273` · admin `:5373` · server `:5473`.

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

- [x] **`workbench-wiring`** — DONE (`f071973`). File tree, Code, Preview iframe and Terminal are real against `/api/sandbox/*`, verified in a browser. `Diff` is a deliberate honest empty state — no route can report a baseline yet. `VibecodingWorkbench` moved to a fourth `Document` tab rather than being deleted, since a tagged HTML doc and a multi-file project are different artifacts

---

## Next

- [ ] **Make Jenzi all pnpm** *(approved)*. Blocked only on the tree being quiet. Requires the `link:` protocol, not plain deps: **`@jini-ai/server` and `@jini-ai/vibecoding` are not published to npm**, so a registry install cannot resolve. Delete `apps/{admin,studio}/package-lock.json`, align the `pnpm@9.0.0` pin with the installed 10.33.2, one root install
- [ ] **Gemini re-run** — a report was produced without working web search; re-run and see whether that's still broken. *Which report is not yet identified — ask Leona*
- [x] **Mount the sandbox provider** — DONE (`dfef8e0`). `apps/server/src/sandbox-routes.ts` via `httpExtensions`, deliberately outside `src/sandbox/`. Five routes behind the bearer gate. Cold boot ~18s (real `npm install` + Vite), warm ~14ms. Sandbox files survive a restart
- [x] **Sandbox loose ends** — DONE (`dfef8e0`). All 107 server tests now pass, `security.test.ts` among them — it had never once run
- [x] **Read Tovu-Runner's provisioner** — DONE. `reports/20-tovu-runner-app-registry-prior-art.md` quotes `reconcile()` and the registry schema in full, so the source is no longer needed for this. (Mined under stale urgency — the entry had since been corrected to say Tovu-Runner is not being deleted soon. Cheap, read-only, and still the design input for the app registry.)
- [ ] **App registry — preview persistence.** The port is `boot()` and nothing else: no id, no lookup. Files now survive a restart (fixed `projectName`); the running app still does not. Design input landed in `reports/20-tovu-runner-app-registry-prior-art.md`, which forces two corrections: prior art exists in **both** Tovu-Runner (the policy — argv-proof gating, four-outcome reconcile) **and** `@jini-ai/sidecar` (the primitives, already a Jenzi dep), so §7.2's "no prior art" is wrong on both halves. And **Jenzi cannot make the argv identity proof today** — the port travels via `env.PORT` and the app id is the child's cwd, neither of which appears in `ps -o command=`. Two fixes and a recommendation in §6.4
- [ ] **Jini change: forward `security` from `createLocalNodeDaemon`.** One field plus one ternary in `create-local-node-daemon.ts:309-316`, which currently hardcodes `mode: 'jini-local'`. `sidecar-strict` already exists, has no loopback exemption, and carries 8 tests — it is simply unreachable from the preset. Landing it lets Jenzi delete `installStrictApiAuth` entirely
- [x] **Use one pinned Node runtime for sandboxes** — DONE (`dfef8e0`). `sandbox/runtime.ts` resolves `ZANA_SANDBOX_NODE_BIN`/`ZANA_SANDBOX_NPM_CLI` and falls back to PATH; `apps/desktop/src/sandbox-runtime.ts` decides the path, so the driver never learns Electron exists. npm@11.19.0 vendored and run on Electron's Node, since Electron ships Node and no npm.
  **What makes the pin real:** the pinned bin dir leads PATH. Pinning only the direct child pins almost nothing — `npm run dev` reaches `node_modules/.bin/vite`, whose `#!/usr/bin/env node` walks straight back out to the user's Node one level down. Verified with system Node removed from PATH entirely: install exited 0 and the preview answered 200 on v24.20.0.
  **Caveat — the pin only engages through the desktop shell.** Running the server standalone (`pnpm dev`) still gets the PATH Node: confirmed live, Studio's terminal reported v24.2.0, not the pinned v24.20.0. That is the documented fallback, but it means dev and desktop run different Node majors.
- [x] **Chat pane is too wide and not resizable** — **DONE before the handoff was written, and listed as open anyway.** Built in `d737bd4`/`2fa4283` (16:12 today, ancestors of the handoff commit `18475d5`). Re-verified live with a real mouse drag at `:5273`: 16px hit area, clamps to `CHAT_MIN_WIDTH_PX` 320 / `CHAT_MAX_WIDTH_PX` 720, the composer textarea itself measures 284px→684px across the drag so the *contents* reflow and not just the container, zero overflowing descendants at either extreme, width persists under `zana.studio.chat-width`, `role="separator"` with Home/End/arrow/Shift-arrow, and `prefers-reduced-motion` kills the transition.
  **The lesson is about the handoff, not the feature:** an item can be listed as open because nobody re-checked before writing it down. Cost one dispatched agent. Verify against the tree before dispatching, not against this file.

---

## Product

- [ ] **Stage 4** — product API via the `httpExtensions` seam; admin talks to the server
- [ ] **Stage 5b** — N apps, keyed, surviving a restart
- [ ] **Stage 6** — deploy
- [ ] **Vue and Angular templates.** Neutrality verified: one `SandboxFile[]` constant plus a dev command each. Template's `dev` script must bind `$PORT`. Both drivers hardcode `npm`, blocking pnpm/yarn-only templates
- [ ] **Make the Jenzi Terminal real.** *(folded into `workbench-wiring`)* `Workbench.tsx:79` `TerminalTabs` is a static mockup of bolt.diy's — `TERMINAL_LINES` is a constant, the buttons do nothing. The daemon has a `terminal` feature and the sandbox can run commands

---

## Debt

- [ ] **`@jini-ai/tokens` branch coverage** — 96.66% against a 98% gate. Five defensive branches in `contract.ts` (116, 150, 163, 166, 450) in a hand-rolled CSS tokenizer. Needs two targeted tests or an accepted-risk note. *The old 100/97.53/100/100 figure is void — measured at load 613*
- [ ] **Jini lockfile fix is uncommitted** in the Jini repo (6-line `packages/tokens` entry, verified `--frozen-lockfile` passes). Jini's git is not mine to commit
- [ ] **vitest version split** — root pins `^2.1.0`, `apps/admin` pins `^5.0.0`
- [ ] **Stale `@app-chassis/*`** in `apps/{admin,studio}/package-lock.json`; regenerates on next install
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
- [ ] ai-dev-shop-6e: spec check, reuse check, repeatable export script (Expo + React sub-skills, routing, Orc-BASH slot, sources.json, option (a) team-only markers) → Jini `packages/agent-plugins/software-engineering` on a branch. No npm publish without the owner.
- [ ] Jenzi: load that plugin into the assistant (Claude, Codex, agy) and run React and Expo trials.
- [ ] Jenzi: write a "how Jenzi works" plugin that links to the software-engineering Expo sub-skills.

## Cross-page AI tests (owner request, relayed by doitforme-9b, 2026-12-05)
- [ ] Audit existing Jenzi AI evals and E2E tests for gaps (Codex), then Codex writes complex multi-page tasks (assert tool calls, approvals, final state). Runs after the plugin job; run only the new tests, one at a time.

## From the AI Dev Shop handover (2026-12-05)
- [ ] Shared-core Orc-BASH skill (core behind injected ports + React web UI + Expo UI), shipped via AI Dev Shop's export_plugin.py. Not started.
- [ ] Owner: commit AI-Dev-Shop's plugin work (don't commit its whole tree; unrelated edits are mixed in). Exporter code not yet reviewed line by line.
- Saved export, evidence and brief: ADS-memory/.local-artifacts/codex-jobs/jini-se-plugin/

## Owner screenshot feedback (2026-12-05)
- [ ] Dock parity + app rename (Codex job jenzi-dock-parity).
- [ ] Preview only allows React imports: support npm packages (shadcn/MUI etc.). Also missing: errors fed back to the agent, undo/versions, backend/data, export/deploy.
- [ ] LATER: Tovu CMS (media, pages) with rendering; React parser for <div data-embed-config='...'> embeds.

## Owner decisions (2026-12-05)
- HANDOFF RULE: Claude subagents Sonnet only, never Opus or forks, through 2026-12-07. Include this in every handoff, and tell the successor to pass it on.
- Jenzi agents ask before download, publish, send, spend or delete (goes in the "how Jenzi works" plugin). No access removed.
- [ ] Codex plans (jenzi-plan-vibe) → owner approves → Codex builds.

## Observability + error boundary in agent-built apps (owner, 2026-12-05)
- [ ] Skill in the software-engineering plugin (author in AI Dev Shop, re-export): apps get error boundaries and vendor-neutral observability ports (Sentry, OpenTelemetry, PostHog), off by default; build on Jini's public ports (core/contracts/observability, core/errors, diagnostics/observability, provider-plugins).
- Reference (PRIVATE, never copy wording to public repos): Tovu docs/ai-app-template.md section 1c (pointer from tovu-93).
- Also include in the vibe-coding plan before approval.

## Build started (owner, 2026-12-05)
- [ ] Codex jenzi-build-demo: Expo render proof, linked web+Expo demo, dark-glass default + swappable looks.
- [ ] Codex jenzi-build-plugin: load plugin into engines, how-Jenzi-works, observability skill.
- [ ] Then: self-fixing errors, undo, data/logins, download/GitHub/publish.
- [ ] npm publish of Jini agent-plugins 0.7.6: NOT confirmed; branch pushed to public GitHub only.

## Screen-layout canvas (owner, 2026-12-06) - NOW HIGH PRIORITY, in a new "Design" nav section
- Decided 2026-12-06: agent writes real screens (no code converter; owner trusts the agent for flexibility). Excalidraw download approved. Dummy-app run (codex-jobs/jenzi-dummy-apps-report.md): previews lose saved data on reload; dock kills builds at 3 min; React forms silently do nothing in the sandbox; title edit breaks paired build; skills not always delivered; agent asks for a Chrome tab when it shouldn't; engine choice leaks across workspaces; tiny phone inputs; no path to real database/login/deploy. Fix job jenzi-fix-dummy-gaps queued (1,2,4,8,9) after Job 1. Owner's phone QR uses 5418/5419: scratch jobs avoid 5410-5419. Approved plan: codex-jobs/jenzi-plan-gaps-design-approved.md (Job 1 agent actions running; Job 2 undo+packages; Job 3 Design). Queued: remove phone-sized Expo web pane and the React Native sidebar page (owner: "that's just mobile size").
- Reuse Jini `@jini-ai/ui/sketch-editor` (Excalidraw-based). Reference (read-only): DoItForMe apps/desktop/src/renderer/pages/design/ (BoardCanvas, ScreenFrame, screen-store) and main/design/{tools,export}.ts. App-only code there: reimplement for Jenzi, don't copy private files (DIFM development/jini-playbook-*).
- Idea: screens as frames beside the code, agent places/edits screens, export screens as React/Expo components feeding the linked app.

## Tomorrow morning (owner asleep, 2026-12-06): screen canvas, copied from DoItForMe, via Codex
- [ ] Copy DIFM's Design Studio approach into Jenzi (reuse Jini sketch-editor). Ask DIFM what it is missing (asked; answer pending).
- [ ] Image-to-screen: agent reads UI PNG/JPEG screenshots on the canvas and builds the real screens (web + Expo) from them.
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
- [ ] Owner yes/no: move all @jini-ai packages 0.7.5 -> 0.7.7 (published, per Tovu) and install @jini-ai/agentic 0.7.7 with it; after running jobs finish; delete old apps/admin, server, desktop, vibecoding
- [ ] Owner to pick the default starter design: Original, Ledger (recommended), Console, Pinboard (533fecc)
- [x] Fix dummy-app gaps: lost data, 3-min cutoff, dead form buttons, engine leak, tiny inputs (caeb197)
- [x] Agent actions (Job 1) a49b52f. Cross-check: fix job jenzi-fix-job1-findings queued (token in error text, wrong-window errors, rejected write shows last success, Start not in parity map, port-tied test). Findings 1-2 (native agent can start share / read phone token) accepted: agents have full access by owner policy.
- [x] Undo + packages (Job 2) 339796b; cross-check jenzi-verify-job2 running
- [x] Gap guard (parity map + test), OM-style; 'gap' exemption removed in 339796b
- [ ] Live chat tool-gap pass with real models (subscriptions only)
- [x] (owner 2026-12-06) Merge jenzi/visible-shell to main (PR #1, PR #2 merged) once the 3b864ed fixes land; restart the owner's window (CDP 9420) to show the new app
- [x] (owner 2026-12-06) Premium black-and-white sample mobile designs in Design (job jenzi-sample-designs: Editorial Mono, Quiet Luxury, Technical Mono); owner to pick a direction for Jenzi/starter theme
- [ ] (owner 2026-12-06) Design forgets the open board when navigating back (job jenzi-fix-design-board-memory)
- [ ] (owner 2026-12-06) Back/forward + top bar, grouped sidebar, Settings (language), Secrets, Trash on Jini 0.7.5 screens (job jenzi-build-shell-nav-settings)
- [ ] (owner 2026-12-06) Drag-to-reorder sidebar: Jini is adding it in 0.7.8 (tovu-93); paused in Jenzi
- [ ] Owner decision 15:20 (via tovu-93): stay on Jini 0.7.5 until 0.7.8; no agentic yet. Jini lifts turn-changes, ainsep-tools/bridge, port picker, dependencies, sample boards: don't move those files; wait for tovu's Host migration list
- [ ] Proposal (doitforme-9b, 2026-12-06): restructure Jenzi to one workspace package per feature (features/<f> with exports . / ./adapters / ./tools / ./react / ./testing; packages/* engines; apps/shell = composition), as OM and DIFM do. Refs: DoItForMe/development/gemini-feature-packages-2026-12-06.md, refactor-master-plan-2026-12-06.md. Needs owner yes; do it after the Jini 0.7.8 migration so files Jini lifts aren't moved twice.
- [ ] Open Marketing: Google Calendar plugin, nav split, Playground indent (handed to OM, waiting on owner there)
- [ ] Owner to decide: iPhone or Android for phone preview; publish @jini-ai/agent-plugins to npm; push Jini 60f23252c; restart window to get CDP 9420
- [ ] Later: app-to-app MCP federation, CDP token security, real database/login/deploy path, logo

## Owner decisions + work (2026-12-06 afternoon)
- [x] Merged jenzi/visible-shell to main (PR #3): back/forward, Settings, Secrets, Trash, Design board memory, Design link/tooltip fix, verifier findings 2-4.
- [ ] UI polish (Codex `jenzi-ui-polish-design-secrets-board`, running): one-row Design toolbar (no duplicate board card), grey boxes become white with hairline borders, REMOVE Board page (owner chose), remove brown frame line.
- [ ] DECIDED: restructure Jenzi like Open Marketing: every feature its own package, apps only wire them, features never import each other (amends ADR-0001). Plan: Codex `jenzi-plan-feature-packages` (read-only). Keep Jini-bound files in place.
- [ ] Add-ons (Plugins, Agent Plugins, Skills, Integrations/MCP) from Jini. Gap report: Codex `jenzi-plan-addons` (read-only); send any gap to tovu/Jini.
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
- [ ] Error boundary plus observability (DIFM relay, owner request 2026-12-06): PLAN DONE at ADS-memory/reports/jenzi-observability-plan.md (defaults taken: local incident endpoint, ID always shown). Build after the nav merge. Originally: plan it for Jenzi from the private playbook §1c (read by path, never copied). Use the noop ErrorReporter and ObservabilityPort from @jini-ai/core/contracts/observability, wrap the root in a boundary (Open Marketing's StudioErrorBoundary shape, or Jini KitErrorBoundary), and inject the noop at the composition root. Sentry, OTel and PostHog become provider plugins later; PostHog sits behind consent. Queued behind the nav verify.

- Owner decision 2026-12-06: **iPhone first** for phone apps (Expo device preview, guidance, store release). Android stays supported, second.
- Plugin split is now 7 (owner-approved 2026-12-06): software-engineering 0.4.0 (core), react, expo-rn (standalone, iPhone first), design-taste (opt-in), database, operations, ai-engineering. When ai-dev-shop-6e sends commits and digests, swap Jenzi's 0.3.0 pin in agent-guidance.ts for all of them at once. Rules: core/database/operations/ai-engineering always on, react for web apps, expo-rn for phone apps, design-taste only on request. Keep 0.3.0 until then.

## Memory profiling (owner via tovu-93, 2026-12-06)
- [ ] Jenzi desktop: put a memory summary chip in the Settings area. Clicking it opens a modal with the full breakdown: an App group (main, renderers, GPU) and a group per running app preview (server, agent, children), each with a Stop button.
  - Import from Jini 0.7.5, which is already installed: @jini-ai/desktop-host/electron/memory-sampler (readDesktopMemory), @jini-ai/platform/process, @jini-ai/core/contracts/site/contracts-resources, @jini-ai/ui/resource-monitor (ResourceTable, useResourceReadings, createResourceStop).
  - Policy, as in Tovu apps/desktop/src/desktop-resources.ts + renderer/ResourcesPanel.tsx: count only our own process tree; warn at 1.5 GB per app and at CPU >=80% over two samples; show unknown as unavailable, never 0.
  - Iron rule: the AI gets a read tool for the same numbers (diagnostics.memory.get). Jini 0.7.9 will ship that tool plus a chip+modal composite. Until then use a thin Jenzi tool over the same sampler, and swap both when 0.7.9 lands.
  - Reference screenshot: Tovu ADS-memory/.local-artifacts/memory-ui/tovu-memory-chip.png. Spec: private Tovu ai-app-template.md section 9b item 7 (read by path only).
- [ ] Apps Jenzi builds: web apps sample their server's own process tree, not the browser. Add a "memory panel" recipe to the operations plugin's guidance (ask ai-dev-shop-6e) or to how-jenzi-works.
- Also requested by doitforme-9b (same ask). Additions: groupMemoryMetric from memory-sampler; Tovu reference resources-ipc.ts; the summary can sit in the settings-wheel dropdown or as a chip next to the gear.
- Order: after the nav merge, next to error boundary/observability (same settings/diagnostics area). Codex builds; Opus designs the chip.
