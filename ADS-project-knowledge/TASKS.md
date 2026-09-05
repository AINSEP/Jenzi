# Zana — task list

Working list, kept current by the coordinator session. Committed so it survives
any session ending. Last updated: 2026-09-05.

Ports: studio `:5273` · admin `:5373` · server `:5473`.

---

## Leona's asks — this session (2026-09-05)

Kept because Leona asked for a running list of everything she has requested, so nothing is lost to
forgetting. Newest at the bottom. Status is the truth, not the intent.

| # | Ask | Status |
|---|---|---|
| A1 | Take over the unfinished work from the `zana-87` session | DONE — parallel handoff, not a takeover; that session stayed active |
| A2 | Spin up the page and give me the address to test myself | DONE — `http://localhost:5273`, daemon on `:5473`, sandbox booted |
| A3 | **Does it work out of the box?** | DONE — **no**. Six blockers, five fatal. `9b9106b` documents them; five share one fix (the pnpm consolidation) |
| A4 | **Does the desktop app work?** | DONE — **yes**. Launches, attaches to a running daemon, renders real Studio. Caveats: packaged build not viable (Vite injects the token), and the Node pin only engages on the spawn path |
| A5 | A draggable bar between chat and workbench; **contents must resize with it, not just the container**; min and max width | IN PROGRESS |
| A6 | Multi-site: sauna.com + cars.org on one Zana, `sites/` like Tovu. Does each get its own admin? | DONE — `reports/21-multi-site-architecture.md`. One admin shell. Decided: one process per site, one site = one app |
| A7 | **Remove the terminal from the web app**; keep it for the desktop app later | PENDING — blocked on A5 landing, same files |
| A8 | Kill the idle subagents | DONE — seven stopped; only the A5 agent left running |
| A9 | **Have you actually run this end to end?** | DONE — **no, and it cannot work today.** The chat agent writes to `<dataDir>/workspace`; Preview serves `<dataDir>/sandboxes/app`. Two unconnected directories |
| A10 | **How do we attach the web app to the admin so it can be controlled from there?** | PENDING |
| A11 | Why does Playwright show less of the page than my own Chrome tab? | DONE — viewport size, not hidden content. Automated window was 993×723; nothing is being withheld |
| A12 | Keep a running task list of everything I ask | DONE — this table |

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

- [ ] **Make Zana all pnpm** *(approved)*. Blocked only on the tree being quiet. Requires the `link:` protocol, not plain deps: **`@jini-ai/server` and `@jini-ai/vibecoding` are not published to npm**, so a registry install cannot resolve. Delete `apps/{admin,studio}/package-lock.json`, align the `pnpm@9.0.0` pin with the installed 10.33.2, one root install
- [ ] **Gemini re-run** — a report was produced without working web search; re-run and see whether that's still broken. *Which report is not yet identified — ask Leona*
- [x] **Mount the sandbox provider** — DONE (`dfef8e0`). `apps/server/src/sandbox-routes.ts` via `httpExtensions`, deliberately outside `src/sandbox/`. Five routes behind the bearer gate. Cold boot ~18s (real `npm install` + Vite), warm ~14ms. Sandbox files survive a restart
- [x] **Sandbox loose ends** — DONE (`dfef8e0`). All 107 server tests now pass, `security.test.ts` among them — it had never once run
- [x] **Read Tovu-Runner's provisioner** — DONE. `reports/20-tovu-runner-app-registry-prior-art.md` quotes `reconcile()` and the registry schema in full, so the source is no longer needed for this. (Mined under stale urgency — the entry had since been corrected to say Tovu-Runner is not being deleted soon. Cheap, read-only, and still the design input for the app registry.)
- [ ] **App registry — preview persistence.** The port is `boot()` and nothing else: no id, no lookup. Files now survive a restart (fixed `projectName`); the running app still does not. Design input landed in `reports/20-tovu-runner-app-registry-prior-art.md`, which forces two corrections: prior art exists in **both** Tovu-Runner (the policy — argv-proof gating, four-outcome reconcile) **and** `@jini-ai/sidecar` (the primitives, already a Zana dep), so §7.2's "no prior art" is wrong on both halves. And **Zana cannot make the argv identity proof today** — the port travels via `env.PORT` and the app id is the child's cwd, neither of which appears in `ps -o command=`. Two fixes and a recommendation in §6.4
- [ ] **Jini change: forward `security` from `createLocalNodeDaemon`.** One field plus one ternary in `create-local-node-daemon.ts:309-316`, which currently hardcodes `mode: 'jini-local'`. `sidecar-strict` already exists, has no loopback exemption, and carries 8 tests — it is simply unreachable from the preset. Landing it lets Zana delete `installStrictApiAuth` entirely
- [x] **Use one pinned Node runtime for sandboxes** — DONE (`dfef8e0`). `sandbox/runtime.ts` resolves `ZANA_SANDBOX_NODE_BIN`/`ZANA_SANDBOX_NPM_CLI` and falls back to PATH; `apps/desktop/src/sandbox-runtime.ts` decides the path, so the driver never learns Electron exists. npm@11.19.0 vendored and run on Electron's Node, since Electron ships Node and no npm.
  **What makes the pin real:** the pinned bin dir leads PATH. Pinning only the direct child pins almost nothing — `npm run dev` reaches `node_modules/.bin/vite`, whose `#!/usr/bin/env node` walks straight back out to the user's Node one level down. Verified with system Node removed from PATH entirely: install exited 0 and the preview answered 200 on v24.20.0.
  **Caveat — the pin only engages through the desktop shell.** Running the server standalone (`pnpm dev`) still gets the PATH Node: confirmed live, Studio's terminal reported v24.2.0, not the pinned v24.20.0. That is the documented fallback, but it means dev and desktop run different Node majors.
- [ ] **Chat pane is too wide and not resizable.** Leona: "it's just too wide… save this for later, but it is a problem." Needs a draggable split between chat and workbench. **The contents must be responsive to the drag, not just the container** — everything inside the chat pane resizes with it — and it wants a min and max width. Explicitly handed to whoever picks this up

---

## Product

- [ ] **Stage 4** — product API via the `httpExtensions` seam; admin talks to the server
- [ ] **Stage 5b** — N apps, keyed, surviving a restart
- [ ] **Stage 6** — deploy
- [ ] **Vue and Angular templates.** Neutrality verified: one `SandboxFile[]` constant plus a dev command each. Template's `dev` script must bind `$PORT`. Both drivers hardcode `npm`, blocking pnpm/yarn-only templates
- [ ] **Make the Zana Terminal real.** *(folded into `workbench-wiring`)* `Workbench.tsx:79` `TerminalTabs` is a static mockup of bolt.diy's — `TERMINAL_LINES` is a constant, the buttons do nothing. The daemon has a `terminal` feature and the sandbox can run commands

---

## Debt

- [ ] **`@jini-ai/tokens` branch coverage** — 96.66% against a 98% gate. Five defensive branches in `contract.ts` (116, 150, 163, 166, 450) in a hand-rolled CSS tokenizer. Needs two targeted tests or an accepted-risk note. *The old 100/97.53/100/100 figure is void — measured at load 613*
- [ ] **Jini lockfile fix is uncommitted** in the Jini repo (6-line `packages/tokens` entry, verified `--frozen-lockfile` passes). Jini's git is not mine to commit
- [ ] **vitest version split** — root pins `^2.1.0`, `apps/admin` pins `^5.0.0`
- [ ] **Stale `@app-chassis/*`** in `apps/{admin,studio}/package-lock.json`; regenerates on next install
- [ ] **E2B driver has never been executed.** No credentials existed when written; no unit test of its own; `listFiles` path assumption flagged inferred-not-confirmed. "Isolation costs one adapter" is really one adapter **plus an integration pass**
- [ ] **Jini's Vite/React template** can't be imported (barrel pulls `@e2b/code-interpreter`) and sets `hmr: false`, failing Stage 5a's own acceptance if copied
- [ ] **Restore admin's dropped test suites** — ~30 features, multi-day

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
