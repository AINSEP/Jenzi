# Zana — task list

Working list, kept current by the coordinator session. Committed so it survives
any session ending. Last updated: 2026-09-05.

Ports: studio `:5273` · admin `:5373` · server `:5473`.

---

## Needs Leona

| # | Item | Note |
|---|---|---|
| L1 | **Tovu: four visual diffs** | `--fg-1` 24→16%, `--fg-3` 34→53% (only contrast *reduction*), `--radius-md` 8→11px, `--jini-*` warm→cool. Must be stated **in the `tovu-07` / `tovu-30` sessions** — they correctly won't act on approval relayed through me |
| L2 | **Tovu: "System" appearance on a dark OS** | Settings panel used to go dark inside a light admin. Now stays light — consistent, but removes the only dark UI "System" could produce |
| L3 | **Tovu: `AppearanceTheme` widening** | Real dark-mode fix spans two repos. Steps 1–2 must land together or Tovu's Settings control regresses |
| L4 | **RemixIcon default-flip** | Recommendation: **don't**. `11-remixicon-default-flip-proposal.md` |
| L5 | **Copyright holder** | LICENSE/NOTICE say "Leona Burime", matching Jini's NOTICE. Change to an entity? |
| L7 | **Tovu-Runner is about to be deleted, and it is the app-registry prior art** | 7,926 LOC; `src/main/project-provisioner.ts` alone is 884 LOC of keyed pool, port allocation, and boot-time `reconcile()` against `lsof`/`ps`. `12-server-reuse-plan.md` §7.2 called the app registry "no prior art in Tovu or Jini" — that was wrong, and the counter-example is the thing being retired. **Mine it before it goes.** It also independently concluded its own registry record could not be trusted, matching what the desktop agent found |
| L6 | **No git remote** | All work is on one Mac. Local commits only; nothing pushed anywhere |

**Declined by Leona — not open work:** credential exposure (11 tokens in `~/.bash_profile`, mode 0644, readable by any same-uid process). Recorded in `17-daemon-security-review.md`. Not in git — all 835 objects scanned, zero hits.

---

## In flight

- [ ] **`workbench-wiring`** — Studio's Workbench (file tree, Code, Diff, Preview, terminal) against `@jini-ai/vibecoding`. Chat is real; everything beside it is still a mockup

---

## Next

- [ ] **Make Zana all pnpm** *(approved)*. Blocked only on the tree being quiet. Requires the `link:` protocol, not plain deps: **`@jini-ai/server` and `@jini-ai/vibecoding` are not published to npm**, so a registry install cannot resolve. Delete `apps/{admin,studio}/package-lock.json`, align the `pnpm@9.0.0` pin with the installed 10.33.2, one root install
- [ ] **Gemini re-run** — a report was produced without working web search; re-run and see whether that's still broken. *Which report is not yet identified — ask Leona*
- [ ] **Mount the sandbox provider.** Built and committed but not wired. Needs an HTTP surface at the `onAfterApiRoutes` seam; the driver must not know about transport
- [ ] **Sandbox loose ends** — add `@jini-ai/sandbox` to `apps/server/package.json` and to `setup-links.sh`; move `src/sandbox/__tests__/` → `apps/server/tests/sandbox/` or the root `apps/**/tests/**` glob runs none of the 61 tests
- [ ] **App registry — preview persistence.** The port is `boot()` and nothing else: no id, no lookup. Every preview URL dies on restart, unrecoverable. Files survive, the running app doesn't. This is the real Stage 5b work
- [ ] **Jini change: forward `security` from `createLocalNodeDaemon`.** One field plus one ternary in `create-local-node-daemon.ts:309-316`, which currently hardcodes `mode: 'jini-local'`. `sidecar-strict` already exists, has no loopback exemption, and carries 8 tests — it is simply unreachable from the preset. Landing it lets Zana delete `installStrictApiAuth` entirely
- [ ] **Use one pinned Node runtime for sandboxes.** `local-session.ts:263` shells out to a bare `'npm'` from the user's PATH, so a machine with no Node cannot run a generated app at all, and whichever version is installed silently becomes part of the product — this box has v24.2.0 on PATH while the shipped Electron carries v24.20.0.
  **Verified: no second runtime is needed.** Electron's own binary with `ELECTRON_RUN_AS_NODE=1` *is* Node — measured v24.20.0 from `apps/desktop/node_modules/electron` (43.6.0). The sandbox should invoke that absolute path instead of trusting PATH.
  **The real gap is npm, not node.** Checked: Electron ships the Node runtime and **no npm**. npm is plain JS (`npm-cli.js`), so vendor that tree and run it on Electron's Node. A step, not a freebie.
  *(An earlier version of this entry claimed Electron bundles npm. It does not — that came from a weak existsSync check.)*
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
