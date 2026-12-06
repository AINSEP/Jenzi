# Zana `apps/desktop` — shell choice, daemon lifecycle, and parallel web/desktop testing

Software Architect (dispatched subagent), 2026-09-05. Persona loaded from
`AI-Dev-Shop/agents/software-architect/skills.md`; evidence rules from
`framework/governance/anti-hallucination-policy.md`.

**Scope.** Jini and Tovu-Runner read-only. Written after building the skeleton, not before, so every
"it does X" below was observed rather than intended. Claims about other codebases carry `file:line`.
Runtime claims are marked **measured** and say what was run.

**Companion to** `12-server-reuse-plan.md` §8 ("Not painting the desktop app into a corner"), which
set this up and got the shape right. Two of its three properties held on contact. The third — §8.1's
"a desktop shell then discovers the server the same way `@jini-ai/cli` does" — is **necessary and
not sufficient**, and §2 below is that correction.

---

## 0. The four answers, before the reasoning

1. **Electron.** Not close, and not primarily about Electron. `@jini-ai/desktop-host` ships both
   assemblies, and only one of them is finished: the Tauri adapter has two of its six ports as
   `NotImplementedError`-throwing stubs and its own factory doc calls it a "narrow C7 spike"
   (`create-tauri-desktop-host.ts:21-27`). Choosing Tauri means Zana writes the parts of Jini's
   desktop package that Jini has not written. §1.

2. **The discovery record is the right mechanism and is not sufficient alone.** `daemon.json` +
   sidecar's pid-liveness check leaves three ways to hand a shell a dead daemon, one of which
   (PID reuse) is a guarantee rather than a risk. The fix is one extra HTTP request. §2.

3. **Attach wins; the shell stops only what the shell started.** Precedence is
   `ZANA_DAEMON_URL` > live discovery record > spawn. This is not a preference — it is the
   parallel-testing requirement written as code, and its corollary (never kill an attached daemon)
   is the same requirement in the other direction. §3.

4. **The origin allow-list needs no new entry, and must not get one.** In dev the shell loads
   Studio's existing Vite origin, which is already the entire allow-list. When the shell spawns a
   daemon it grants its own origin **into that child's environment at spawn time** — a grant scoped
   to a process the shell owns, which cannot widen a daemon anyone else is using. §4.

**And one finding that reorders the sequel rather than this design:** Tovu-Runner is not the
desktop-shell prior art it looks like. It is a **fleet supervisor** — 9,818 LOC whose centre of mass
is supervising N `tovu serve` children, which is Zana's Stage 5b, not Zana's Stage 1. §7.

---

## 1. Electron vs Tauri

### 1.1 What `@jini-ai/desktop-host` actually is

Real, substantial, and **not a stub** — the first thing worth establishing, because the dispatch
allowed for it being abandoned. 2,294 LOC across 6 shared port modules, an Electron assembly, a
Tauri assembly, and 30 test files. `package.json` describes it as "shell-agnostic desktop-host
ports: single-instance lock, window lifecycle, protocol handling, sidecar launch, paths, and
config", and the source matches the description.

`DesktopHostPorts` is six ports (`ports.ts:18-25`): `singleInstance`, `windowLifecycle`,
`protocolHandler`, `sidecarLauncher`, `renderService`, `shell`. Each backend builds one from
injected structural surfaces — the package has no `electron` or `@tauri-apps/*` dependency at all,
only `@jini-ai/core`.

**It has consumers.** Two: Jini's own `examples/reference-desktop` (Electron —
`examples/reference-desktop/src/main.ts:4-7`) and Tovu-Runner (Electron —
`Tovu-Runner/src/main/main.ts:16`, plus `SidecarHandle`/`SidecarLauncherPort` in
`project-provisioner.ts:13`). **Zero Tauri consumers exist anywhere in Jini, Tovu, or Tovu-Runner.**

### 1.2 The asymmetry between the two assemblies

This is the decision, and it is visible in one file each.

| Port | `./electron` | `./tauri` |
|---|---|---|
| `singleInstance` | real | real (listener-only — the Rust plugin settles the lock before JS runs, `tauri-surfaces.ts:8-17`) |
| `windowLifecycle` | real | real |
| `protocolHandler` | real | **throws `NotImplementedError`** (`tauri-protocol.ts:15-22`) |
| `sidecarLauncher` | `createNodeSidecarLauncher()`, free (`create-electron-desktop-host.ts:27`) | caller must supply a `TauriSidecarCommandApi` (`create-tauri-desktop-host.ts:36`) |
| `renderService` | real | **throws `NotImplementedError`** (`tauri-render-service.ts:24-35`) |
| `shell` | real | real |

The Tauri factory's own doc: *"Narrow C7 spike… `protocolHandler` and `renderService` are
NotImplementedError-throwing stubs"* (`create-tauri-desktop-host.ts:21-27`). Not inference — the
package says so about itself.

### 1.3 The one that decides it: spawning processes

Zana's shell must start a Node daemon, and that daemon must spawn agent CLIs discovered on `PATH`.

Electron's main process **is** a Node process, so `createNodeSidecarLauncher()` is `node:child_process`
directly (`desktop-host/src/sidecar.ts:141-179`), and the shell can `import { readLiveDaemonRegistryRecord }
from '@jini-ai/sidecar'` in-process. The skeleton does exactly that.

Tauri's shell process is Rust, and the JS side cannot spawn. Jini's own adapter states why:
*"a real Tauri webview has no direct Node process-spawning access; sidecars are launched through the
shell plugin's allowlisted `Command.sidecar` mechanism"* (`tauri-sidecar.ts:1-11`). The interface
that survives contact is the tell:

```ts
spawnSidecar(binaryName: string, args: string[], env?): Promise<TauriChildProcessLike>  // tauri-surfaces.ts:79
```

**`binaryName`, not a path.** That is the allowlist model — sidecar binaries are declared at build
time. It fits a fixed set of bundled binaries. It does not fit "spawn whichever of 23 agent CLIs the
user has on their `PATH`", which is the thing Zana's daemon exists to do
(`12-server-reuse-plan.md` §2a: `agent-executor.ts` spawns a CLI subprocess for 23 of 24 registered
defs). Zana would end up shipping a Node sidecar whose only job is to spawn the real processes —
a third process to work around the second one being Rust.

### 1.4 The honest case for Tauri, and why it loses anyway

Bundle size is real: a Tauri app is single-digit MB against Electron's ~150 MB, and that is the only
axis where Tauri wins outright.

It wins less than the headline suggests **here**, because Zana ships a Node runtime regardless. The
daemon is `apps/server/src/main.ts` under Node, and a packaged Tauri app must bundle or locate a Node
binary (~50 MB) to run it. Trading a 150 MB app for a 55 MB app is a real saving; trading it for
"and now write the two missing ports, and a Rust supervision layer, and a Node sidecar to spawn
processes" is not, for a product whose desktop shell is not yet its differentiator.

**Verdict: Electron 43.** Matching Tovu-Runner (`^43.2.0`) and Jini's reference example
(`^43.2.0`) — the two consumers whose bug reports would otherwise be about a version Zana alone runs.

**Re-evaluation trigger.** Revisit if Jini's Tauri assembly gets `protocolHandler` and
`renderService`, *and* the daemon stops needing to spawn CLIs on the host (e.g. all execution moves
into `@jini-ai/sandbox`'s E2B driver). Both, not either.

---

## 2. How the shell finds the daemon

### 2.1 The mechanism is right

`createLocalNodeDaemon` writes `<dataDir>/daemon.json` (`url`/`host`/`port`/`pid`/`startedAt`) once
the real bound port is known, and removes it on `stop()` guarded by pid so a late-shutting old daemon
cannot delete a newer one's record (`create-local-node-daemon.ts:453,388`;
`sidecar/src/daemon-registry.ts:58-71`). `discoveryFile` can override the path or disable it
(`create-local-node-daemon.ts:186-191`). `@jini-ai/cli` already reads it
(`cli/src/local-daemon-discovery.ts:63-71`).

**Measured:** booted `apps/server` with `PORT=0`; it published `daemon.json` with port 54014 and
removed it on `SIGTERM`. So §8's "do not hardcode a port" is not merely advice — the record is the
only way to know the port, and the skeleton never mentions 5473.

### 2.2 Where §8.1 is not enough

§8.1 says a shell "discovers the server the same way `@jini-ai/cli` does". That reader
(`readLiveDaemonRegistryRecord`) validates the record's shape and checks the pid is alive
(`daemon-registry.ts:128-133`). Good, and it handles the ordinary crash. **Three cases pass that
check and still yield a daemon that is not there:**

1. **PID reuse.** `isProcessAlive` is `process.kill(pid, 0)` (`daemon-registry.ts:84-93`) — it asks
   whether *a* process holds that number, never whether it is the one that wrote the record. After a
   crash the OS reissues pids freely. This is not a rare race; on a laptop that churns processes it
   is a matter of time.
2. **A live but wedged daemon.** Process exists, record accurate, nothing answers.
3. **A different process on the port.** The daemon died, its port was reused by another dev server,
   and a shell that trusts `record.url` points a window at a stranger.

None is exotic and all three produce the same symptom — a window that loads and does nothing —
which is the most expensive kind of failure to diagnose.

**Fix: two-stage discovery.** File (with sidecar's liveness check) narrows the candidate; one HTTP
request confirms it. `GET /api/health` is the correct probe because it is reachable with no token by
construction — it is in http-kit's `OPEN_PROBE_PATHS` and the `health` feature mounts it in the
`probe` phase, ahead of every security middleware (both recorded with `file:line` in
`apps/server/src/security.ts:38-45`).

**This is what Tovu-Runner already concluded.** It does not trust its own registry either: `startProject`
calls `isSidecarServing(port)` — a real `GET /` — before believing a row that claims to be running,
and its comment says the point outright: it exists so a stale entry does not "let `startProject` tear
down and relaunch a sidecar the launch path is perfectly happy with"
(`Tovu-Runner/src/main/project-provisioner.ts:241-251`). Independent arrival at the same answer.

Implemented in `apps/desktop/src/daemon-discovery.ts` (`discoverLiveDaemon`). It returns `null`
uniformly for all four "no daemon" cases, because the caller's next move is identical for each.

### 2.3 Not solved, and deliberately not

**Crash of an owned daemon.** `daemon.json` is only removed on a graceful `stop()`, so a crash leaves
a stale record — which stage 1 catches and stage 2 confirms. But the shell does **not** restart it:
`SidecarLauncherPort` has no respawn ladder, no backoff, no crash-loop cap (`12-server-reuse-plan.md`
§2b item 1 measured this correctly against `sidecar.ts`'s 184 lines). A skeleton that invented half a
restart policy would be a fork bomb the first time the daemon failed deterministically at boot. The
skeleton logs the exit and stops; §6 lists this as the first thing to build, from
`daemon-supervisor.ts`'s decision logic in Tovu.

**The token file, for later.** `apps/server/src/security.ts` provisions `<dataDir>/api-token` and
`installStrictApiAuth` gates every non-probe path — but **`apps/server/src/main.ts` does not import
that module**, so nothing is written and nothing is gated today (verified: no `api-token` in
`.zana-data`, and `main.ts` has no `./security.js` import). The skeleton reads the token
opportunistically and sends it when present, so it keeps working on the boot where that wiring lands
rather than turning into a wall of 401s. It is not a Zana-desktop concern beyond that.

---

## 3. Who owns the daemon's lifecycle

### 3.1 Precedence

1. **`ZANA_DAEMON_URL`** — attach to exactly that, never spawn. An operator naming a daemon has said
   which one they mean; falling back to spawning a different one would silently override them. So
   unreachable is an *error* here, where everywhere else it means "spawn instead".
2. **A live discovery record** — attach. The common development case, and the one that makes the
   parallel flow work.
3. **Otherwise** — spawn, and own it.

### 3.2 The corollary that matters more than the precedence

**The shell stops only what the shell started.** `DaemonAttachment.owned` carries that from the
attach decision to the quit handler; `stop()` is a no-op for an attached daemon.

Both halves are load-bearing and they fail in opposite directions:

- Spawning unconditionally puts a second daemon on the same `dataDir` — two processes on the same
  sqlite files, two writers racing for one `daemon.json`.
- Killing an attached daemon on quit terminates the daemon serving someone's browser session.

**Measured, both directions:**

| | Setup | Result |
|---|---|---|
| Cold | empty `dataDir` | spawned, `owned: true`, port 54269 (ephemeral, not 5473); on quit the record was removed and the process exited |
| Warm | `apps/server` already running on 54390 | `already running, pid 38781`, `owned: false`; after the shell quit, the daemon was **still running** and its record **intact** |

### 3.3 One defect found by running it

`before-quit` covers Cmd-Q and the last window closing. It does **not** cover a signal: the first
Electron run was sent `SIGTERM` and the shell exited leaving the daemon alive, still holding its port
and its record. That matters because `npm run dev` and every process supervisor stop their child
exactly that way. Fixed by routing `SIGTERM`/`SIGINT` through `app.quit()`, which reaches
`before-quit`; re-measured, the record is now removed and the daemon exits.

`SIGKILL` still orphans it, and nothing in-process can change that. It is survivable rather than
silent for a reason that belongs to §2: the next shell's record-plus-health probe finds the orphan
**alive** and attaches to it, instead of spawning a duplicate onto the same `dataDir`. Recovery is a
property of the discovery design, not of a signal handler — which is the argument for §2's second
stage restated from the other end.

### 3.4 The interpreter

The daemon is spawned as `node <repoRoot>/apps/server/src/main.ts` — `node` from `PATH`, and
specifically **not** `process.execPath`, which inside Electron main is the Electron binary (spawning
it boots a second copy of the app). Using `PATH` also ties the desktop flow to the same interpreter
`pnpm --filter @zana/server dev` already uses, including the Node version `apps/server`'s
untranspiled `src/main.ts` needs. `ZANA_NODE_BIN` is the override and the packaging answer.

`cwd` and `ZANA_DATA_DIR` are both stated explicitly on the child, because `apps/server` resolves its
`dataDir` default against `process.cwd()` (`apps/server/src/main.ts:25`) and a double-clicked macOS
bundle has cwd `/`. §8 point 2 names this trap; the shell derives everything from `import.meta.url`.

---

## 4. Testing website and desktop in parallel

### 4.1 The constraint nobody would guess from the outside

**Studio never builds an absolute daemon URL.** Every call is a same-origin relative path —
`fetchWithTimeout('/api/runs', …)` and `fetch('/api/runs/:id/events')`
(`apps/studio/src/data/daemonFetch.ts:76,95`), whose module doc states there is deliberately no base
URL because "all seven routes are same-origin through Vite's `/api` proxy".

Two consequences, neither negotiable:

- **`file://` is not an option.** A relative `/api/runs` on a `file://` page resolves to a local
  path. The shell would have a working window and a dead application, with nothing in Studio wrong.
- **Whatever origin serves Studio must also serve `/api`.** Otherwise every request is cross-origin
  and meets http-kit's guard.

### 4.2 Which makes the dev answer trivial, and correct

Vite already is that origin: it serves Studio on :5273 and proxies `/api` to the daemon
(`apps/studio/vite.config.ts:20`), and `http://localhost:5273` + `http://127.0.0.1:5273` are already
the daemon's *entire* allow-list (`apps/server/src/security.ts:78-81`).

So the shell loads `http://localhost:5273` and changes nothing about the daemon's trust config. The
desktop window becomes a **second client of an origin that is already trusted**, not a new origin
that has to be trusted. That is also precisely why the two can be tested in parallel: both are
viewing the same origin and neither owns it.

Concretely, three long-lived processes and no port negotiation between them:

| Process | Port | Started by |
|---|---|---|
| daemon (`@zana/server`) | ephemeral, or 5473 by default | whoever gets there first — shell or `pnpm dev` |
| Studio (Vite) | 5273 | `pnpm --filter @zana/studio dev` |
| desktop shell | none — it binds nothing | `pnpm --filter @zana/desktop dev` |

The shell listens on no port at all, which is why adding it costs nothing.

`ZANA_STUDIO_URL` exists for the case this requirement actually creates: Vite's `strictPort: false`
(`apps/studio/vite.config.ts:9`) means a second Studio lands on 5274, and a shell hardcoding 5273
would silently attach to the *first* developer's dev server. The port is not discoverable from
outside Vite, so an explicit override is the only honest fix.

### 4.3 The allow-list decision, stated as a decision

> **The allow-list gets no new standing entry. A shell that spawns a daemon grants its own origin
> into that child's environment, at spawn time.**

`apps/server`'s `applyOriginAllowList` honours an operator-supplied `JINI_ALLOWED_ORIGINS` outright
and only defaults when it is unset (`security.ts:434-438`). So the shell sets it on the child it
spawns — and a daemon the shell merely *attached to* is untouched. **A shell can never widen trust on
a daemon someone else is using.** That property is what makes the dispatch's "widening it is a
security decision" answerable without weakening anything: the grant is scoped to a process the
grantor owns, and it disappears with that process.

It grants the *union*, not just its own origin — replacing the list would revoke :5273's access and
break the browser flow the moment the desktop app launched.

**Measured** against a shell-spawned daemon:

```
GET /api/agents   Origin: http://localhost:5273  -> 200
GET /api/agents   Origin: http://evil.example    -> 403
```

Today the union is a no-op (the shell's origin *is* :5273), so the mechanism is exercised without yet
granting anything new. That is the right time to have built it.

**What is deliberately not being done:** adding a `zana-desktop://` or `app://` scheme to the
allow-list. `desktop-host` has a `protocolHandler` port and Electron implements it, so it is
available — and it would mean the daemon trusting a custom scheme whose contents are whatever the
shell decided to serve. §5 gets the same result with an origin the daemon can reason about.

---

## 5. The packaged path — designed, not built

Not needed for dev, and it is where the origin question gets a second, harder answer. Recorded so the
first person to package the app does not re-derive it.

There is no Vite in a packaged app, so something must serve Studio's built `dist` **and** `/api` from
one origin. That something is the shell: a loopback HTTP server in Electron main, on an ephemeral
port, serving static assets and proxying `/api` to the daemon. Then:

- The page's origin is `http://127.0.0.1:<shellPort>`, which the shell grants to the daemon it spawns
  via §4.3's mechanism — already implemented (`spawnedDaemonOriginEnv`).
- The proxy injects `Authorization: Bearer <token>` from `<dataDir>/api-token`, so
  `daemonAuthHeaders()` in Studio can stay empty (`daemonFetch.ts:34-36`) and the credential never
  reaches renderer JavaScript.
- **In attach mode this does not work**, because the shell cannot add its origin to a daemon it did
  not start. A packaged app should therefore spawn, or be pointed at a daemon already configured for
  it. Stated because the dev-mode precedence (attach wins) is the opposite default.

This is roughly 100 lines and one decision, not a redesign.

---

## 6. What the skeleton does, and does not

`apps/desktop`, `@zana/desktop`. The `apps/*` glob in `pnpm-workspace.yaml` already covers it —
**checked; no workspace change was needed and none was made.**

| File | LOC | What |
|---|---|---|
| `src/main.ts` | ~180 | Electron assembly. The only file importing `electron` |
| `src/daemon-discovery.ts` | ~145 | Two-stage discovery, `dataDir` resolution, token read |
| `src/daemon-supervisor.ts` | ~185 | Attach-or-spawn, ownership, graceful stop |
| `src/studio-target.ts` | ~150 | Target URL, origin grant, diagnostic page |
| `setup-links.sh` | 27 | Links `@jini-ai/{desktop-host,sidecar}`, mirroring `apps/server/setup-links.sh` |

Three of the four are Electron-free on purpose: the decisions worth testing do not need a display,
and `main.ts` is an assembly point in the same sense Tovu-Runner's is
(`Tovu-Runner/src/main/main.ts:1-14`).

**Does** — all measured, not asserted:

- Boots on `pnpm --filter @zana/desktop dev` (`tsc` then `electron .`).
- Finds a running daemon and attaches, or spawns one and waits for it to become discoverable.
- Loads Studio and locks navigation to its origin; `window.open` denied outright.
- Single-instance: a second launch focuses the first and exits (observed — a leftover instance made
  the second run exit silently, which is the correct behaviour).
- On quit, stops a daemon it started and leaves one it attached to.
- Shows a diagnostic page naming the command to run when Studio is not being served, instead of
  Chromium's `ERR_CONNECTION_REFUSED`.
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The sandbox is affordable
  because there is no preload — Tovu-Runner has to run `sandbox: false` to load an ESM preload
  (`Tovu-Runner/src/main/main.ts:63-66`) and this shell has no reason to pay that.

**Does not:**

- **No respawn on crash.** §2.3. First thing to add, and it should come from
  `Tovu/apps/website/src/server/runtime/lifecycle/daemon-supervisor.ts`'s ladder rather than be
  invented (`12-server-reuse-plan.md` §2b item 1).
- **No packaging.** No `electron-builder`, no icon, no signing. §5 is the design, not the build.
- **No static serving / proxy.** §5. Dev depends on Vite being up.
- **No IPC and no preload.** Nothing privileged is exposed to the renderer, so a bridge would be a
  hole with nothing behind it. Adding one means adding a preload, dropping `sandbox: true`, and an
  origin check on every handler (`examples/reference-desktop/src/main.ts:73-77` is the reference).
- **No tests.** The three logic modules were written to be testable — pure functions plus an injected
  `SidecarLauncherPort` — and are exercised end-to-end by hand below, but no vitest suite is
  committed. Machine test-concurrency cap; flagged rather than skipped quietly.
- **No `@zana/admin` surface.** Admin is not a daemon client yet (`security.ts:68-72`).

**Verification actually run** (one Node harness, one Electron boot, no vitest, no `--coverage`):
cold spawn on `PORT=0` → attached second shell → attached `stop()` is a no-op → allow-list 200/403 →
owner `stop()` removes the record; then the same in the real shell, in both cold and warm modes,
including the `SIGTERM` defect and its fix.

---

## 7. Tovu-Runner is not the prior art it looks like

The dispatch asked what capability must survive its retirement. The answer is larger than a shell,
and it lands on a different Zana stage than this document.

Tovu-Runner is 9,818 LOC. Its `package.json` describes it as *"Desktop fleet supervisor for Tovu
sites: create, run, and manage N local `tovu serve` instances"*, and the code matches. The shell part
— what this document designs — is a small fraction. The bulk is:

- **A fleet supervisor.** `project-provisioner.ts` (884 LOC): a SQLite project registry, port
  allocation over a 3001-4000 range with a bind probe (`:121-137`), launch + readiness + tracked
  handles, and a boot-time `reconcile()` that re-validates every row claiming a live process against
  `lsof`/`ps` and corrects the ones that are lying (`:43-53`, `:637-660`).
- **An in-process Jini daemon.** `runner-daemon.ts` (372 LOC) constructs `RunLifecycle`,
  `AgentExecutor`, `ToolExecutor` and `DelegatedToolBridge` **inside Electron main**, and its header
  explains why that co-location is mechanical rather than stylistic: `DelegatedToolBridge.execute()`
  calls `lifecycle.emit()` on the object in that process, so a process boundary makes tool events
  land in a different log and the chat silently shows a turn with no tool activity
  (`runner-daemon.ts:1-11`).
- **An MCP bridge and a site-assistant tool surface** (`runner-mcp-bridge.ts`, `runner-tools.ts`,
  `site-assistant-mcp.ts` — ~1,100 LOC) letting each site's own assistant call fleet verbs under a
  per-project principal.

**Two things follow for Zana.**

**(a) The capability to preserve is Stage 5b, not Stage 1.** `12-server-reuse-plan.md` §7.2 named the
app registry — "N apps ↔ their sandboxes ↔ their lifecycles ↔ where each one's data lives, surviving
a server restart" — as bucket (d), no prior art in Tovu or Jini. That is **not quite right, and the
correction is favourable**: Tovu-Runner is prior art for it. `project-provisioner.ts` is a keyed pool
of supervised child processes with persistence and boot-time reconciliation against the OS. It is for
`tovu serve` children rather than sandboxes, and its port range is a policy Zana would replace — but
the registry/reconcile/tracked-handle shape is written, and it is being retired. Whoever removes
`Tovu-Runner` should read it before deleting it. This belongs in Zana's Stage 5b design, not here.

**(b) Zana's shell is deliberately smaller, and should stay that way.** Tovu-Runner hosts a daemon
in-process because it *is* the product. Zana's daemon is `apps/server`, already exists, and is a
separate process for good reasons. The shell should stay a shell. The one thing to carry across is
`reconcile()`'s posture — verify the record against the machine, never trust it — which is §2.2 by
another name, arrived at independently by the codebase being retired.

---

## 8. Handoff contract

**Inputs used.** `Jini/packages/desktop-host/**` (all of `src/`, both assemblies);
`Jini/packages/sidecar/src/{daemon-registry,index,port,paths}.ts`;
`Jini/packages/server/src/create-local-node-daemon.ts`; `Jini/packages/cli/src/local-daemon-discovery.ts`;
`Jini/examples/reference-desktop/**`; `Tovu-Runner/{package.json,src/main/*,src/renderer/*}` (read-only);
`Zana/apps/server/src/{main,security}.ts`, `Zana/apps/server/setup-links.sh`,
`Zana/apps/studio/{package.json,vite.config.ts,src/data/daemonFetch.ts}`, `Zana/pnpm-workspace.yaml`;
`12-server-reuse-plan.md`.

**Output.** `Zana/apps/desktop/**` (new). No file outside it was modified. `pnpm-workspace.yaml`
unchanged — checked, `apps/*` already matches.

**Risks.** (1) No respawn: a daemon that crashes leaves the shell showing a live window against a
dead backend until relaunch. (2) Dev depends on Vite being up; the diagnostic page makes that legible
but does not remove it. (3) `electron` was installed into `apps/desktop/node_modules` (43.6.0) — the
`@jini-ai` symlinks there were verified intact afterwards, but anyone running `npm install` in that
directory should re-run `setup-links.sh`. (4) The packaged path (§5) is unbuilt and is where the
origin/token questions get harder.

**Unverified, flagged rather than filled.**
- Whether `@jini-ai/desktop-host`'s `renderService`/`protocolHandler` are needed by Zana at all. Not
  used by the skeleton; not investigated.
- `apps/admin`'s eventual daemon relationship. Out of scope and deliberately untouched.
- Whether Tovu's own new `apps/desktop` (being built concurrently) should share anything with this
  one. Not examined — different repo, different product shape.

**Required change in a file I do not own: none.** The design was chosen partly so that stayed true —
§4.3's spawn-time grant exists precisely because it needs no edit to `apps/server`'s allow-list.

**Suggested next assignee.** Programmer, for respawn (§2.3) and a vitest suite for the three
Electron-free modules. Software Architect returns for §5 (packaging) when a distributable is actually
wanted, and — separately and more urgently — for the Stage 5b fleet registry, where §7(a) says
`Tovu-Runner/src/main/project-provisioner.ts` should be read before it is deleted.
