# Tovu-Runner's App Registry — Prior Art Extraction

- Agent: CodeBase Analyzer
- Date: 2026-09-05
- Target: `/Users/la/Programming/Tovu-Runner` (about to be deleted; this report is the surviving record)
- Secondary: `/Users/la/Programming/_archive-Tovu-Runner-presplit`
- Purpose: supply Zana's Stage 5b app registry with an implementation this repo already shipped
- Status: READ-ONLY analysis. Nothing in Tovu-Runner or the archive was modified, built, or run.

---

## Sampling Notice

**Files read in full:** `src/contracts/project.ts`, `src/main/project-registry.ts`,
`src/main/project-provisioner.ts` (all 884 lines), `src/main/child-process`-equivalent surfaces,
`src/main/tovu-cli.ts` (lines 1–200 and 349–370), `src/main/main.ts` (lines 210–340, 525–603),
Tovu-Runner’s historical backlog (see JPL for current work), `package.json`,
`node_modules/@jini-ai/desktop-host/dist/sidecar.d.ts`.

**Zana files read for contrast:** `apps/server/src/sandbox/local-provider.ts`,
`local-session.ts`, `child-process.ts`, `index.ts`;
`apps/server/node_modules/@jini-ai/sidecar/dist/{index,daemon-registry}.d.ts`;
`apps/server/node_modules/@jini-ai/sqlite/dist/db/connection/connection.js`;
`ADS-memory/.local-artifacts/zana-gap-analysis-2026-09-04/12-server-reuse-plan.md`
(sections 5b, 7.2, and the bucket-(d) claim).

**Note:** `local-provider.ts` and `local-session.ts` were modified by a concurrent agent during
this analysis (a `runtime.ts` Node/npm pin was added). Every Zana line citation below was
re-verified against the post-change files.

**Not read:** Tovu-Runner's renderer (`App.tsx`, `App.hooks.ts`, `ProjectGrid.tsx` — UI, not
registry), the MCP/chat surfaces (`runner-mcp-bridge.ts`, `runner-daemon.ts`, `fleet-chat-*`),
`secure-credentials.ts` beyond its call sites, and `tovu-cli.ts` lines 200–349. None of these
own registry state. The archive was structurally surveyed but not read file-by-file.

**Confidence by finding:**
- Pool record shape and persistence: **High** (read the DDL, the row type, and every writer).
- Port allocation: **High** (single allocation site, read end to end).
- `reconcile()` logic: **High** (quoted verbatim below from source, plus its boot call site).
- "The record cannot be trusted" conclusion: **High** (encoded in three independent places).
- What not to copy: **Medium-High** (Electron-specific parts are unambiguous; the "accidental
  complexity" judgment is mine, and marked as such where it is a judgment).

**One correction to the brief.** The dispatch attributed "hand-wrote 1,155 lines instead of using
`@jini-ai/server`'s preset" to this repo. It is not this repo. The reuse plan says that of **Tovu's**
`server/inbound/assistant/agent-daemon-server.ts` (`12-server-reuse-plan.md:26`, `:78`) — a different
codebase. Tovu-Runner is a 9.7k-LOC Electron supervisor; its cautionary-tale material is real but
different, and §5 below names the actual items rather than the borrowed one.

---

## 1. The keyed pool

**An app is identified by a UUID `id`, and the record lives in SQLite — one row per app, in a
table Tovu-Runner layers onto a database handle it does not own.**

The record has two representations, which is worth copying: a persisted row and a redacted DTO.

### 1.1 The persisted row — `project-registry.ts:30-50`

```ts
export interface RunnerProjectRow {
  id: string;
  slug: string;
  displayName: string;
  installDir: string;
  port: number;
  templateId: string;
  templateVersion: string | null;
  tovuSiteId: string | null;
  tovuWorkspaceId: string | null;
  databaseKind: DatabaseProviderKind;
  databaseLabel: string | null;
  providerSecretRef: string | null;
  desiredState: ProjectDesiredState;
  status: ProjectLifecycleStatus;
  statusDetail: string | null;
  processGeneration: number;
  lastPid: number | null;
  createdAt: string;
  updatedAt: string;
}
```

### 1.2 The DDL — `project-registry.ts:99-131`

The constraints are the load-bearing part; three of them are doing real work.

```sql
CREATE TABLE IF NOT EXISTS runner_projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  install_dir TEXT NOT NULL UNIQUE,
  port INTEGER NOT NULL UNIQUE CHECK (port BETWEEN 1 AND 65535),
  template_id TEXT NOT NULL,
  template_version TEXT,
  tovu_site_id TEXT,
  tovu_workspace_id TEXT,
  database_kind TEXT NOT NULL,
  database_label TEXT,
  provider_secret_ref TEXT,
  desired_state TEXT NOT NULL,
  status TEXT NOT NULL,
  status_detail TEXT,
  process_generation INTEGER NOT NULL,
  last_pid INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)

CREATE TABLE IF NOT EXISTS runner_project_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
)
```

- `port ... UNIQUE` is the last line of defence behind the allocator (§2). Two concurrent creates
  that both probe the same free port produce a UNIQUE violation rather than two apps on one port.
- `install_dir ... UNIQUE` is the same guarantee for the filesystem.
- No foreign key from `runner_project_events.project_id` — deliberate; `deleteProject` deletes
  events explicitly (`project-registry.ts:175-178`) with the reason stated at `:67-71`: orphaned
  events can only render as an unnamed UUID in the activity feed.

### 1.3 The lifecycle vocabulary — `contracts/project.ts:7-16`

```ts
export type ProjectLifecycleStatus =
  | 'provisioning' | 'starting' | 'running' | 'stopping'
  | 'stopped' | 'failed' | 'blocked';

export type ProjectDesiredState = 'running' | 'stopped';
```

**`desiredState` and `status` are separate columns, and this is the single most reusable modelling
decision in the file.** `desiredState` is what the operator asked for; `status` is what is true.
`shutdown()` writes `status: 'stopped'` and deliberately leaves `desiredState` alone
(`project-provisioner.ts:607-610`) so a later reader can tell "the operator stopped this" apart
from "the app quit while this was running". `stopProject` writes both (`:528`). Nothing consumes
that distinction today — the comment says so — but the information is preserved rather than
destroyed, which is what makes auto-start a later decision rather than a later migration.

`processGeneration` increments on every launch (`project-provisioner.ts:141-142`) and names the log
file (`:146`, `logs/<id>/<generation>.log`), so restarts do not overwrite the previous boot's log.

### 1.4 The redacted DTO — `contracts/project.ts:26-41`, `project-registry.ts:291-309`

`ProjectRecord` is what crosses the IPC boundary. `toProjectRecord` drops `tovuSiteId`,
`tovuWorkspaceId`, `providerSecretRef`, `processGeneration`, and `lastPid`, and collapses
`databaseKind`/`databaseLabel` into a `{ kind, label? }` summary. The file header states the rule:
"no vendor DB credential or connection-string field ever crosses this boundary in either direction"
(`contracts/project.ts:4-5`).

**For Zana:** the equivalent split is registry row (server-internal, carries pid) vs. what the
Studio/admin sees. A pid on the wire buys the client nothing and hands a browser-reachable surface
a number the server acts on destructively.

### 1.5 Where the table lives — and a hazard that transfers to Zana verbatim

`openProjectRegistry(dbDir)` (`project-registry.ts:133-136`) calls `@jini-ai/sqlite`'s
`openDatabase`, then layers its own `runner_`-prefixed tables onto the returned handle with plain
`CREATE TABLE IF NOT EXISTS`. It exposes that handle as `ProjectRegistry.db`
(`project-registry.ts:52-59`) so other modules can add their own tables without opening a second
connection — `working-directory-store.ts` and `fleet-conversation-store.ts` are the two callers
(`main.ts:255-257`).

The header at `project-registry.ts:5-19` calls this a "SINGLETON HAZARD". **I verified the claim
against Zana's own installed copy rather than trusting the comment** —
`apps/server/node_modules/@jini-ai/sqlite/dist/db/connection/connection.js:10-33`:

```js
let dbInstance = null;
let dbFile = null;
export function openDatabase(projectRoot, { dataDir } = {}) {
    const dir = dataDir ? path.resolve(dataDir) : path.join(projectRoot, '.jini');
    const file = path.join(dir, 'app.sqlite');
    if (dbInstance && dbFile === file) return dbInstance;
    if (dbInstance) closeDatabase();          // <- silently severs the previous connection
    ...
    migrate(db);                              // <- always runs Jini's fixed schema; no opt-out
```

The hazard is real and applies to Zana unchanged. Two mitigating facts for Zana:

- The resolved file is `<dataDir>/app.sqlite`, or `<projectRoot>/.jini/app.sqlite` when no
  `dataDir` is given. Tovu-Runner passed a bare directory as the first positional argument
  (`main.ts:222, 255`), so its registry lives at `<userData>/runner-db/.jini/app.sqlite`.
- **Nothing in `@jini-ai/server` or `@jini-ai/daemon`'s shipped `dist/` calls `openDatabase`**
  (verified by grep across both packages in `apps/server/node_modules`). Zana's registry is
  therefore free to be the one and only caller in the server process. Make that a stated invariant
  in the file header the way Tovu-Runner did, because the failure mode is silent.

---

## 2. Port allocation

**Two-stage: the registry says "not already assigned", the OS says "actually bindable". Both must
agree. There is no reclamation step, and no collision-retry loop — the port is a column, released
when the row is deleted.**

`project-provisioner.ts:57-58`:

```ts
const PORT_RANGE_START = 3001;
const PORT_RANGE_END = 4000;
```

`project-provisioner.ts:121-138`:

```ts
function probePortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '127.0.0.1');
  });
}

async function allocatePort(): Promise<number> {
  for (let candidate = PORT_RANGE_START; candidate <= PORT_RANGE_END; candidate += 1) {
    if (deps.registry.isPortTaken(candidate)) continue;
    if (await probePortAvailable(candidate)) return candidate;
  }
  throw new Error('No free port available for a new instance.');
}
```

`isPortTaken` is `SELECT COUNT(*) ... WHERE port = ?` (`project-registry.ts:200-201`).

**Reclamation:** none, by design. A port is bound to a row for that row's whole life. It is freed
only by `deleteProject` dropping the row (`project-registry.ts:238`). A stopped app keeps its port
reserved, so its preview URL is stable across stop/start — which is exactly the property Zana's
brief asks for ("each with a port and a preview URL, surviving a daemon restart").

**Collisions** are handled at three layers, and it is worth naming all three because Zana's current
driver has only the weakest of them:

1. **Same-process concurrent creates** — a serialization chain, because there is no id yet to key
   on (`project-provisioner.ts:323-332`):
   ```ts
   /** Guards the create path, where no project id exists yet to serialize on: two concurrent
    *  creates could otherwise both resolve the same free port before either inserts its row
    *  (`isPortTaken` is registry-only), and the loser would throw a raw UNIQUE violation. */
   let createChain: Promise<unknown> = Promise.resolve();

   function createProject(input: CreateProjectInput): Promise<ProjectRecord> {
     const next = createChain.then(() => createProjectUnserialized(input));
     createChain = next.catch(() => undefined);
     return next;
   }
   ```
2. **Foreign process holding the port** — detected at boot by `reconcileRow`'s
   `probePortAvailable` check (`:835`) and reported as `'failed'` with a human-readable
   `statusDetail`, never silently retried onto a different port.
3. **The `UNIQUE` constraint** as the backstop.

### 2.1 What Zana already has, and where it is better

`apps/server/src/sandbox/local-provider.ts:143` keeps a shared `reservedPorts` set across every
`boot()` and passes it to `@jini-ai/sidecar`'s `allocatePort`, with the reason documented at
`:134-142`: `allocatePort` probes by binding port 0 and closing it, and its default `reserved` set
is fresh per call, which would defeat the guard.

**Zana's allocator is better than Tovu-Runner's for the in-process case and worse for the durable
one.** Better: bind-port-0 avoids a linear scan and the shared `reserved` set closes the
probe-to-bind window. Worse: the set is in-memory only, so it says nothing after a restart, and an
ephemeral port is not stable — the preview URL changes on every boot.

**Recommendation:** keep `@jini-ai/sidecar`'s `allocatePort` for the *probe*, but persist the result
in the registry row and prefer the recorded port on a re-boot of a known app, falling back to a
fresh allocation only when the recorded one is genuinely unavailable. That gets Tovu-Runner's URL
stability without reintroducing its 1000-iteration scan.

---

## 3. `reconcile()` at boot — the centrepiece

Called from `main.ts:327`, `await`ed, before any IPC handler is registered and before the window
opens. The comment at `main.ts:320-326` states why the ordering is mandatory:

> Before anything can read a project row, and awaited for that reason. A row still claiming
> 'running' from a previous app run is not a cosmetic wrong label: `ProjectWorkspace` renders
> the `<webview>` on `status === 'running'` and the start panel only on its else branch, so a
> stale row shows a dead site with no way to start it — a dead end whose only exit is editing
> sqlite by hand.

That is the same dead end Zana would ship: a preview URL rendered from a row, pointing at nothing.

### 3.1 The entry point — `project-provisioner.ts:849-871`, quoted in full

```ts
/**
 * Boot-time reconciliation is not only the fix for the SIGTERM/SIGINT-covered shutdown path
 * (`main.ts`'s termination-signal handlers) — it is the SOLE recovery for the paths that path
 * cannot cover. `kill -9`, an OOM kill, a crash, or a power loss all end this process without
 * running any JS at all: POSIX defines `SIGKILL` as uncatchable and unblockable by any process,
 * so no handler anywhere could intercept it. Every row that claimed a live process is exactly as
 * likely to be stranded by one of those as by an ordinary `kill`; this function does not
 * distinguish the cause, and by design never will — the orphan/port checks above are what make
 * "how did this row get stranded" not matter to how it gets corrected.
 */
async function reconcile(): Promise<void> {
  const stale = deps.registry
    .listProjects()
    // The map is empty at boot, which is the only place this runs today. Skipping tracked
    // projects anyway means a later caller cannot make the reconciler fight the launcher over
    // a process that is genuinely this run's.
    .filter((row) => RECONCILABLE_STATUSES.includes(row.status) && !runningSidecars.has(row.id));

  // Rows are independent, and one orphan refusing SIGTERM costs `ORPHAN_GRACEFUL_TIMEOUT_MS`
  // — serially that is the boot delay multiplied by the fleet size. Routed through the same
  // per-project chain the lifecycle verbs use so an operator's first click cannot race it.
  await Promise.all(stale.map((row) => serializeByProject(row.id, () => reconcileRow(row))));
}
```

Supporting constant, `project-provisioner.ts:60-66`:

```ts
/**
 * The statuses that assert a live process behind the row, and therefore the only ones a restart
 * can find stale in a way that matters. The rest ('provisioning', 'stopped', 'failed', 'blocked')
 * all render the start panel already, so a stale one of those is wrong but still recoverable by
 * clicking the button that is right there.
 */
const RECONCILABLE_STATUSES: readonly ProjectLifecycleStatus[] = ['starting', 'running', 'stopping'];
```

### 3.2 The per-row decision — `project-provisioner.ts:800-847`, quoted in full

```ts
/**
 * Corrects one row that claims a live process, having established there is no `runningSidecars`
 * entry for it in this process.
 *
 * The orphan case is the one that needs a decision rather than a rule. Electron can be killed
 * outright — a raw `kill`, a crash, a logout — and `tovu serve` does not die with it, so the
 * child outlives the supervisor and keeps listening on the project's port. Runner comes back
 * with no `SidecarHandle` for it and can therefore never stop it, never reload it, and cannot
 * start a replacement either, because the port it needs is taken by a process it does not know
 * about. Leaving that alive is not the conservative option — it is a site the operator can
 * neither use nor get rid of from inside the app.
 *
 * So the orphan is reclaimed by terminating it, but ONLY where `isProjectSidecar` can prove from
 * the process's own argv that it is this project's `tovu serve`. `last_pid` on its own proves
 * nothing, and killing whatever inherited a recycled number would be a far worse failure than
 * the stale row this function exists to fix. Where the proof is unavailable the reconciler kills
 * nothing and writes down what it found instead, which is also what it does for the narrower
 * case of a port held by something else entirely.
 *
 * Never auto-starts, even where `desiredState === 'running'`. Bringing sites up at app boot is a
 * product decision nobody has made; correcting the status is enough to put the start button back.
 */
async function reconcileRow(row: RunnerProjectRow): Promise<void> {
  const { pid: orphanPid, listenerRuledOut } = resolveOrphanPid(row);

  if (orphanPid !== null && (await terminateOrphan(orphanPid, row))) {
    deps.registry.updateProject(row.id, { status: 'stopped', lastPid: null, statusDetail: null });
    deps.registry.recordEvent(row.id, 'reconciled_orphan_reclaimed', `pid=${orphanPid} outlived the previous app run`);
    return;
  }

  // Asked of the port rather than the pid, because the port is what a restart actually needs.
  // A row whose pid died but whose port is still held (a `tovu serve` that got far enough to
  // listen before Runner recorded its pid, say) would otherwise be reported clean and then fail
  // to start for a reason nothing had written down.
  if (await probePortAvailable(row.port)) {
    deps.registry.updateProject(row.id, { status: 'stopped', lastPid: null, statusDetail: null });
    deps.registry.recordEvent(row.id, 'reconciled_stale_status', `was '${row.status}' with no live process`);
    return;
  }

  const detail = buildPortConflictDetail(row, orphanPid, listenerRuledOut);
  // 'failed' rather than 'stopped': both put the start button back, but only this one is true,
  // and `statusDetail` is rendered right above that button — so the operator finds out why a
  // start is likely to fail before spending a click on it.
  deps.registry.updateProject(row.id, { status: 'failed', lastPid: orphanPid, statusDetail: detail });
  deps.registry.recordEvent(row.id, 'reconcile_port_conflict', detail);
}
```

### 3.3 How it decides a recorded process is still alive

Three probes, in strict order, each answering a narrower question than the last.

**(a) Does the number name a process at all** — `project-provisioner.ts:617-631`:

```ts
/** Whether a pid still names a process. Signal 0 delivers nothing; it runs only the kernel's
 *  existence-and-permission check. EPERM means a process with that number DOES exist but belongs
 *  to another user — which for a child this app spawned is only possible after the number was
 *  recycled, and `isProjectSidecar` is what settles that. "Alive" is the honest answer to this
 *  narrow question either way. The pid guard is not paranoia: `process.kill(0, …)` signals the
 *  whole process group, and `last_pid` is a plain nullable INTEGER column. */
function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}
```

The `pid <= 1` guard is not decorative. `process.kill(0, sig)` on POSIX signals the *entire process
group*, and `last_pid` is a nullable INTEGER with no CHECK constraint. A zero in that column would
turn a liveness probe into a group signal.

**(b) Is it *our* process** — `project-provisioner.ts:641-651` and `:700-716`:

```ts
/**
 * The full argv of a live process, or undefined if it cannot be read.
 *
 * `ps` because Node exposes no way to read another process's argv, and this only has to answer
 * for children Runner itself spawned on the platforms it ships to. `-ww` is load-bearing: macOS
 * otherwise truncates the line to the terminal width, cutting off the trailing arguments that
 * are the entire basis of the identity check below.
 */
function readProcessCommand(pid: number): string | undefined {
  try {
    return execFileSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      timeout: 5000,
    }).trim();
  } catch {
    // Non-zero exit (the process died between the liveness check and here), or no `ps` at all.
    return undefined;
  }
}

/**
 * Whether `pid` is positively THIS row's `tovu serve` — not merely a number that is currently in
 * use by something.
 *
 * Everything the reconciler does with a pid after this returns true is destructive, and pids are
 * recycled: the number sitting in `last_pid` since the last app run can name an unrelated process
 * by the time Runner boots again. So the test is against the argv Runner itself constructed in
 * `buildTovuServeLaunchSpec` — the install dir, which embeds the project's uuid and therefore
 * cannot collide with anything else on the machine, plus the port it was launched on. Substring
 * rather than token matching because the install dir lives under `app.getPath('userData')`, which
 * on macOS contains a space.
 */
function isProjectSidecar(pid: number, row: RunnerProjectRow): boolean {
  const command = readProcessCommand(pid);
  if (command === undefined) return false;
  return command.includes(row.installDir) && command.includes(`--port ${row.port}`);
}
```

The identity proof only works because the launch argv was *designed* to carry it.
`buildTovuServeLaunchSpec` (`tovu-cli.ts:349-370`) produces:

```ts
return {
  command: resolveNodeBinary(),
  args: [
    cliEntryPath,
    'serve',
    options.dir,                                  // <- install dir, embeds the project uuid
    '--port',
    String(options.port),                         // <- matched as the literal `--port N`
    ...(options.workspaceId ? ['--workspace', options.workspaceId] : []),
  ],
  env,
};
```

And the install dir is minted as `${id}--${slug}` (`project-provisioner.ts:337`), which is what
makes the substring globally unique. **This is a two-file invariant with no test holding it
together** — see §5.4.

**(c) Who is on the port, when there is no recorded pid** — `project-provisioner.ts:667-698`:

```ts
/**
 * The single pid listening on `port`, or `undefined` if that cannot be established with
 * confidence — `lsof` is missing, times out, finds nothing, or (rarer) reports more than one
 * pid for the same port, which this makes no attempt to disambiguate.
 *
 * Exists for the row whose `last_pid` is null: `launchAndTrack` writes `status: 'starting'` and
 * spawns the child BEFORE it can write a pid back (that only happens after `waitUntilReady`
 * resolves), so a kill inside that ~20s window can leave a live listener with nothing in the
 * registry naming it. Without this, `resolveOrphanPid` below has no pid to hand to
 * `isProjectSidecar` at all, and the row falls straight to "port taken by something unknown" —
 * which reads to the operator as a THIRD-PARTY conflict even when the "something" is Runner's
 * own orphan.
 */
function findPortListenerPid(port: number): number | undefined {
  try {
    const output = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
      encoding: 'utf8',
      timeout: LSOF_TIMEOUT_MS,
    }).trim();
    const pids = [...new Set(output.split('\n').map((line) => line.trim()).filter(Boolean))];
    // More than one distinct pid on the same port is not a case worth resolving here — picking
    // wrong would hand `isProjectSidecar` a pid to clear for termination on a guess.
    if (pids.length !== 1) return undefined;
    const pid = Number(pids[0]);
    return Number.isInteger(pid) ? pid : undefined;
  } catch {
    return undefined;
  }
}
```

**Which evidence gets used** — `project-provisioner.ts:749-773`. The asymmetry here is subtle and is
the part most likely to be got wrong on a reimplementation:

```ts
/**
 * The common case is `last_pid` itself: proven live, then proven THIS row's `tovu serve` by
 * `isProjectSidecar`. A row can also have no `last_pid` at all — `launchAndTrack` only writes it
 * back after `waitUntilReady` resolves, so a kill during that ~20s window can leave a listening
 * child with nothing recorded. Only for THAT case is the port itself asked who is listening
 * (`findPortListenerPid`), and the exact same argv proof run against whatever answers — not run
 * when `last_pid` IS recorded but fails the checks (dead, or now belongs to something else): a
 * live recorded pid that fails `isProjectSidecar` already answered the identity question, and
 * re-asking via the port would let a stale record be silently replaced by an unrelated match.
 */
function resolveOrphanPid(row: RunnerProjectRow): { pid: number | null; listenerRuledOut: boolean } {
  const recorded = row.lastPid;
  if (recorded !== null) {
    const pid = isProcessAlive(recorded) && isProjectSidecar(recorded, row) ? recorded : null;
    return { pid, listenerRuledOut: false };
  }

  const listener = findPortListenerPid(row.port);
  if (listener === undefined) return { pid: null, listenerRuledOut: false };
  return { pid: isProjectSidecar(listener, row) ? listener : null, listenerRuledOut: true };
}
```

A recorded-but-failing pid is **terminal**. It does not fall through to the port probe. Falling
through would let a stale record quietly adopt an unrelated process that happens to hold the port.

### 3.4 What it does when record and reality disagree

Four outcomes, and the reconciler never guesses between them:

| Reality | Row becomes | Event | Kills anything? |
|---|---|---|---|
| Orphan found, argv-proven, and terminated | `stopped`, `lastPid: null`, detail cleared | `reconciled_orphan_reclaimed` | Yes — SIGTERM, then SIGKILL after re-proof |
| No live proven process, port now free | `stopped`, `lastPid: null`, detail cleared | `reconciled_stale_status` | No |
| Port held, listener proven not ours (or recorded pid failed the argv test) | `failed` + "Port N is held by a process Runner did not start, so it was left alone." | `reconcile_port_conflict` | No |
| Port held, nothing could be identified at all | `failed` + "Port N is in use, but Runner could not identify the process holding it, so it was left alone." | `reconcile_port_conflict` | No |

The two "left alone" messages are deliberately distinct — `project-provisioner.ts:775-798`:

```ts
/**
 * `orphanPid` non-null only means `terminateOrphan` already tried and failed on a pid PROVEN to
 * be this row's own — that failure gets its own, sharper sentence. Null covers two truths that
 * must not be flattened into one message: a listener was found and its argv did NOT match this
 * row (`listenerRuledOut`, or a recorded pid that failed the same check), which is an honest
 * "not us"; or nothing could be checked at all — no recorded pid, and `lsof` gave no single
 * answer for the port — which is an honest "we don't know", not the flat "Runner did not start
 * this" the pre-fix version asserted even when it had never looked.
 */
function buildPortConflictDetail(
  row: RunnerProjectRow,
  orphanPid: number | null,
  listenerRuledOut: boolean,
): string {
  if (orphanPid !== null) {
    return `Its process (pid ${orphanPid}) survived the last session and did not stop when asked.`;
  }
  if (listenerRuledOut || row.lastPid !== null) {
    return `Port ${row.port} is held by a process Runner did not start, so it was left alone.`;
  }
  return `Port ${row.port} is in use, but Runner could not identify the process holding it, so it was left alone.`;
}
```

"We looked and it isn't ours" and "we never managed to look" are different facts, and a prior
version of this code conflated them. That regression is recorded in the comment, and it is the kind
of thing a reimplementation gets wrong on the first pass.

### 3.5 Termination — re-proof before SIGKILL, `project-provisioner.ts:718-747`

```ts
/**
 * Terminates a positively-identified orphan, mirroring `shutdownSidecar`'s SIGTERM-then-SIGKILL
 * bargain — `tovu serve` closes its sqlite handle from its own SIGTERM handler, and that handler
 * is worth waiting for here for exactly the reason it is worth waiting for on a normal stop.
 * Returns whether the process is actually gone.
 */
async function terminateOrphan(pid: number, row: RunnerProjectRow): Promise<boolean> {
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return !isProcessAlive(pid);
  }

  for (let waited = 0; waited < ORPHAN_GRACEFUL_TIMEOUT_MS; waited += ORPHAN_POLL_INTERVAL_MS) {
    await delay(ORPHAN_POLL_INTERVAL_MS);
    if (!isProcessAlive(pid)) return true;
  }

  // Re-identified before escalating, and deliberately at the cost of a second `ps`: the SIGTERM
  // above may well be what ended the process, and in the seconds since, the kernel could have
  // handed the number to something new. A SIGKILL is unrecoverable for whoever receives it.
  if (!isProjectSidecar(pid, row)) return false;
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already gone between the check and the signal, which is the outcome being asked for.
  }
  await delay(ORPHAN_POLL_INTERVAL_MS);
  return !isProcessAlive(pid);
}
```

**The re-proof between SIGTERM and SIGKILL is the single detail most likely to be dropped on a
reimplementation, and it is the one with the worst failure mode.** Five seconds elapse between the
two signals. The SIGTERM may well be what killed the process; the kernel is then free to hand the
number to something new; and SIGKILL is not survivable. Two `ps` calls is a cheap price.

Constants — `project-provisioner.ts:68-76`:

```ts
const ORPHAN_GRACEFUL_TIMEOUT_MS = 5000;   // matches desktop-host's DEFAULT_GRACEFUL_SHUTDOWN_TIMEOUT_MS
const ORPHAN_POLL_INTERVAL_MS = 100;
const LSOF_TIMEOUT_MS = 5000;
```

Both OS-command probes carry a hard timeout so a hung `ps`/`lsof` degrades to "cannot say" instead
of wedging boot.

---

## 4. What it learned the hard way

**The conclusion: a registry row's `last_pid` proves nothing on its own, and every destructive
action must be gated on independent, out-of-band proof of identity — the process's own argv.**

Tovu-Runner reached this independently of Zana's desktop agent. It is encoded in four places, which
is what makes it a conclusion rather than a defensive habit:

**(a) In `stopProject`'s runtime behaviour** — `project-provisioner.ts:514-525`. It refuses to
signal a pid it did not spawn *in this process*:

```ts
async function stopProjectUnserialized(id: string): Promise<ProjectRecord> {
  const entry = runningSidecars.get(id);

  // A previous app run's sidecar PID belongs to Runner's own process memory
  // only; after a restart there is nothing left to trust that PID to still
  // be the right process, so a missing map entry is treated as "already
  // stopped" rather than attempting to signal anything.
  if (!entry) {
    deps.registry.updateProject(id, { status: 'stopped', desiredState: 'stopped', lastPid: null });
    deps.registry.recordEvent(id, 'stopped_by_operator');
    return toProjectRecord(deps.registry.getProject(id)!);
  }
  ...
```

**(b) In `isProjectSidecar` itself** — the argv proof (§3.3b). The doc comment states the rule in
one sentence: *"Everything the reconciler does with a pid after this returns true is destructive,
and pids are recycled."*

**(c) In `hasHealthySidecar`** — the same distrust turned inward, at
`project-provisioner.ts:440-459`. **This is the subtler half, and the brief did not anticipate it:
an in-memory handle is untrustworthy too.**

```ts
/**
 * Whether this project already has a sidecar that is actually serving — and, where it has a
 * tracked one that is NOT, discards it first so the caller can launch a replacement into a free
 * port. The side effect is the point, so the name is a question the answer is trustworthy for:
 * false means "nothing is serving and nothing is in the way".
 *
 * A tracked handle proves only that the child has not EXITED. `onExit` cannot fire for a process
 * that is wedged, blocked on its own sqlite handle, or stopped, and none of those serve a page.
 * `startProject` used to return the row unchanged on presence alone, which turned a start against
 * such a sidecar into a silent success: `runner.project.start` reported the project as already
 * running, nothing happened, and no error said why. Only this path pays for the probe — a cold
 * start finds no entry and returns on the first line.
 */
async function hasHealthySidecar(id: string, row: RunnerProjectRow): Promise<boolean> {
  const tracked = runningSidecars.get(id);
  if (tracked === undefined) return false;
  if (await isSidecarServing(row.port)) return true;
  await discardUnresponsiveSidecar(id, tracked);
  return false;
}
```

So the distrust is total and symmetric: **the persisted row cannot be trusted (pids recycle), and
the in-memory handle cannot be trusted either (a live child is not a serving child).** In both
cases the fix is the same shape — go and ask the world, then act.

Note also that the health predicate is deliberately shared with the launch path
(`project-provisioner.ts:240-260`): `isSidecarServing` uses the exact `GET /` + `res.ok` test that
`waitUntilReady` accepts, because *"a second, stricter definition here would let `startProject` tear
down and relaunch a sidecar the launch path is perfectly happy with — and then do it again on the
next click, forever."*

**(d) In prose, in Tovu-Runner’s historical backlog** — where they wrote the conclusion down as a known gap:

> **A process outliving its Runner is unreachable.** `runningSidecars` is in-memory, so a
> `tovu serve` still alive from a PREVIOUS app run cannot be stopped or deleted by the next
> one — `stopProject` treats a missing map entry as "already stopped" (deliberately: a
> recorded `last_pid` is not trustworthy after a restart, PIDs get reused). `deleteProject`
> inherits this and it is worse there: the install dir is removed out from under a process
> that keeps serving the deleted site until the machine reboots or someone kills it by hand.
> Closing it properly means an ownership check that survives restarts — a pidfile in the
> install dir, or probing the port and matching the boot line — not trusting `last_pid`.

**This TODO entry is now partly stale, and the drift is instructive.** It proposes exactly the fix
that `reconcile()` already implements (an ownership check that survives restarts, by probing the
port and matching the launch line). The residual gap is narrower than the text claims: `reconcile()`
runs at boot before the window opens (`main.ts:327`), so by the time an operator can click anything,
an orphan has already been reclaimed or the row marked `failed`. What is genuinely still open is the
*mid-session* case — an app that dies and gets orphaned while Runner keeps running, where nothing
re-runs the reconciler. **Treat the TODO's diagnosis as correct and its scope as out of date.**

### 4.1 The prior art Zana already owns and the brief did not mention

`@jini-ai/sidecar` — which Zana already depends on and Tovu-Runner never did (its `package.json`
lists `@jini-ai/{agent-runtime,chat,core,daemon,desktop-host,protocol,sqlite}` and no `sidecar`)
— **ships the single-record version of this exact conclusion.** From
`apps/server/node_modules/@jini-ai/sidecar/dist/daemon-registry.d.ts`:

```ts
export interface LocalDaemonRegistryRecord {
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly pid: number;
  readonly startedAt: string;
}
export declare function resolveDaemonRegistryPath(dataDir: string, fileName?: string): string;
export declare function writeDaemonRegistryRecord(registryPath: string, record: LocalDaemonRegistryRecord): Promise<void>;
export declare function removeDaemonRegistryRecordIfCurrent(registryPath: string, pid: number): Promise<void>;
export declare function isProcessAlive(pid: number): boolean;
export declare function readLiveDaemonRegistryRecord(registryPath: string): Promise<LocalDaemonRegistryRecord | null>;
```

Its module doc (`daemon-registry.d.ts:4-12`) states the same principle in the same words Tovu-Runner
arrived at independently: a reader must not trust *"a stale record left behind by a daemon that
crashed rather than shutting down cleanly"*, and `readLiveDaemonRegistryRecord` is described at
`:64-72` as *"the combined 'read, don't just trust' discovery primitive"*.

All of it is exported from the package barrel (`index.d.ts`, last two lines).

**What it gives Zana for free:** `isProcessAlive` (same `process.kill(pid, 0)` + EPERM-is-alive
semantics as Tovu-Runner's), atomic record write, guarded removal (`removeDaemonRegistryRecordIfCurrent`
— only deletes if the record still names your pid, which closes the fast crash-restart race),
and the liveness-checked read.

**What it does NOT give, and what must come from Tovu-Runner:**
- It is **one record**, not a keyed pool. One daemon per `dataDir`.
- Its liveness check is **pid-only**. There is no argv identity proof, so it can confirm "a process
  with that number exists" but never "that process is *mine*". It is a *discovery* primitive
  (should I connect to this?), not a *destructive-action* gate (may I kill this?).
- It has no port allocation, no reconciliation policy, and no notion of desired-vs-actual state.

**So the correct synthesis for Zana is: `@jini-ai/sidecar`'s primitives + Tovu-Runner's policy.**
That is a materially different answer from "invent it" (the reuse plan's bucket (d)) and from
"port Tovu-Runner wholesale".

---

## 5. What NOT to copy

### 5.1 Electron-specific — has no Zana equivalent, drop it

- **The `SidecarLauncherPort` dependency.** `project-provisioner.ts:13` imports `SidecarHandle` /
  `SidecarLauncherPort` from `@jini-ai/desktop-host`. That interface is small
  (`desktop-host/dist/sidecar.d.ts:23-33`: `launch()`, `waitUntilReady()`, `shutdown()`,
  `process`, `logPath`). **Zana already has the equivalent and it is better**:
  `apps/server/src/sandbox/child-process.ts`'s `SpawnedProcess` does `detached: true` +
  process-group signalling (`:70-82`, `:120-125`), which `desktop-host` does not — Tovu-Runner
  needed a workaround for exactly that omission:
  ```ts
  /** `SidecarHandle.shutdown()` only WAITS for exit unless given `requestShutdown` — it
   *  never signals the child on its own. Without this, every stop silently hangs for
   *  `gracefulTimeoutMs` (5s) doing nothing, then hard-`SIGKILL`s ... */
  function shutdownSidecar(handle: SidecarHandle): Promise<void> {
    return handle.shutdown({ requestShutdown: async () => { handle.process.kill('SIGTERM'); } });
  }
  ```
  (`project-provisioner.ts:232-238`.) Do not import `desktop-host` into Zana's server to get this.

- **`resolveNodeBinary` and the whole Node-discovery apparatus** — `tovu-cli.ts:118-205`. ~90 lines
  probing Homebrew, MacPorts, Volta, nvm, fnm, asdf, and `n`, because *"a .app launched from Finder
  inherits a bare PATH"* (`:151-152`) and because Tovu's `better-sqlite3` is compiled for system
  Node's ABI, not Electron's (`:191-200`). **Zana's server already runs under a real Node.**
  This is pure Electron tax.

- **`app.getPath('userData')` path resolution and the packaged/dev `resolveTovuRoot` split**
  (`tovu-cli.ts:56-113`). Zana uses `ZANA_DATA_DIR` (`apps/server/src/main.ts:29`).

- **The IPC channel constants and `assertMainRenderer` gating** (`contracts/project.ts:66-79`,
  `main.ts:335-353`). Zana's transport is HTTP through `composeJiniKernel`'s `onAfterApiRoutes`
  seam (`apps/server/src/sandbox/index.ts:18-21`), not `ipcMain.handle`.

### 5.2 Accidental complexity — my judgment, flagged as such

- **The 1000-iteration linear port scan** (§2). `@jini-ai/sidecar`'s `allocatePort` already does
  this better, and Zana already calls it (`local-provider.ts:42, 134-139`). Keep the *record* of the
  port; drop the *scan*.

- **The hand-rolled `isProcessAlive`** (`project-provisioner.ts:623-631`). Byte-for-byte equivalent
  to `@jini-ai/sidecar`'s exported one. Import it.

- **`processGeneration` as a persisted column.** It exists only to name a log file
  (`project-provisioner.ts:146`). If Zana's log naming can use a timestamp or a run id, this column
  and its participation in every UPDATE statement (`project-registry.ts:229`) can go. Low stakes
  either way.

- **The three parallel serialization mechanisms.** `serializeByProject` (`:305-321`), the separate
  `createChain` for creates (`:326-332`), and the `expectedStop` flag + identity-checked map deletes
  (`:155, 203-205, 269-277`). Each is individually justified by a comment naming a real bug, and I
  am not claiming any is wrong. But three mechanisms guarding one map is a lot of surface with zero
  test coverage (§5.4), and a fresh implementation should consider a single per-key async mutex.

- **`statusDetail` doubling as a UI string.** `summarizeError` (`:279-294`) strips stack frames and
  truncates to 200 chars *because the project card would otherwise blow out the grid*. That is a
  presentation concern living in a persistence field. Zana should store the full error and truncate
  at render.

### 5.3 The genuinely POSIX-only part — a decision to make, not a bug to inherit

`project-provisioner.ts:653-665` documents, at length, that `ps` and `lsof` are POSIX-only and that
no Windows path was written *deliberately*:

> There is no packaged Windows build today to hold a `tasklist`/`Get-CimInstance Win32_Process`
> path accountable, and writing one against a platform nobody runs it on is how a "supported" path
> quietly rots into a silent no-op. `isProjectSidecar` and `findPortListenerPid` already fail closed
> on any thrown error, so a hypothetical Windows run takes the same safe "cannot confirm, do not
> touch it" branch every other identification failure takes.

This is the right posture and it is worth copying *as posture*. Zana's own
`child-process.ts:24-27` already makes the same call for process-group signalling. Make sure the
two files agree, and say so in one place.

### 5.4 The most important thing not to copy: the absence of tests

**`project-provisioner.ts` has zero direct test coverage.** 884 lines that `SIGKILL` processes
(`:741`) and `rm -rf` directories (`:569`), with no test file. The only test that mentions the
provisioner is `src/main/site-assistant-project-scope.test.ts`, and it stubs the whole thing:

```ts
const provisioner: ProjectProvisioner = {
  ...
  reconcile: () => Promise.resolve(),
```
(`site-assistant-project-scope.test.ts:82`.)

The whole repo has four test files (`src/main/site-assistant-project-scope.test.ts`,
`src/main/fleet-conversation-store.test.ts`, `test/renderer/persistable-messages.test.ts`,
`test/renderer/folder-drop.test.ts`). None covers the registry, the allocator, or the reconciler.

Two consequences for Zana:

1. **The two-file argv invariant is unguarded.** `isProjectSidecar` matches
   `` `--port ${row.port}` `` (`:715`) against argv built in a *different file*
   (`tovu-cli.ts:364-365`). Change `--port` to `-p`, or switch the port to an env var, and the
   identity proof silently returns `false` forever — every orphan becomes "port held by a process
   we did not start", nothing is ever reclaimed, and no test fails. **Zana must have a test that
   spawns a real process with its real launch spec and asserts the identity check finds it.**
2. **The reconciler's four branches are exactly the shape unit tests are for** — a fake registry,
   a fake process prober, and four assertions. There is no reason for Zana to inherit the gap.

---

## 6. Implementation guide for Zana

A Programmer should be able to work from this section alone.

### 6.1 Shape

```
apps/server/src/apps/
  app-registry.ts        # SQLite rows + statements. Mirrors project-registry.ts.
  app-supervisor.ts      # Lifecycle verbs + reconcile. Mirrors project-provisioner.ts.
  contracts.ts           # Row type, DTO, status unions. Mirrors contracts/project.ts.
```

The supervisor takes the registry, the `SandboxProviderPort`, and roots as **constructor deps**
(`ProjectProvisionerDeps`, `project-provisioner.ts:21-36`) — that shape is what makes the whole
thing testable without a machine, and it is the one structural decision to copy exactly.

### 6.2 Row (adapted; keep every column whose absence would cost a probe)

| Column | Why it must persist |
|---|---|
| `id` (uuid, PK) | The key. Must appear in the sandbox project dir name — see §6.4. |
| `slug` UNIQUE | Human-facing name; allocated with a `-2`, `-3` suffix loop (`project-provisioner.ts:112-119`). |
| `project_dir` UNIQUE | The sandbox root. Half the identity proof. |
| `port` UNIQUE CHECK 1..65535 | Stable preview URL across restarts. |
| `desired_state` | 'running' \| 'stopped' — what the operator asked for. Never overwritten by a crash. |
| `status` | 'provisioning'\|'starting'\|'running'\|'stopping'\|'stopped'\|'failed'\|'blocked' — what is true. |
| `status_detail` | Why. Nullable. Store untruncated; truncate at render (§5.2). |
| `last_pid` | Nullable. **A hint, never an authority.** |
| `created_at` / `updated_at` | ISO-8601 strings. |

Plus an append-only `app_events` table (`project_id`, `kind`, `detail`, `created_at`) — the
reconciler writes four distinct event kinds and they are the only forensic record of what it did.

### 6.3 Storage

Layer `zana_`-prefixed tables onto **one** `openDatabase` call, as `project-registry.ts:133-136`
does, and expose the handle so later stores reuse it (`ProjectRegistry.db`, `:52-59`). Put the
singleton warning in the file header — verified live at
`@jini-ai/sqlite/dist/db/connection/connection.js:24-27`, and nothing in `@jini-ai/server` or
`@jini-ai/daemon` competes for it today (§1.5).

### 6.4 The identity invariant — decide this first

Everything downstream depends on it. Pick a launch argv that carries the app id, and write the
proof against it:

```ts
// Launch (must contain both):  <project_dir including the uuid>  ...  --port <port>
function isAppProcess(pid: number, row: AppRow): boolean {
  const command = readProcessCommand(pid);   // ps -ww -p <pid> -o command=   (the -ww matters)
  if (command === undefined) return false;
  return command.includes(row.projectDir) && command.includes(`--port ${row.port}`);
}
```

**Zana's current driver does not satisfy this.** `local-provider.ts:149-152` names the project dir
`app-${randomUUID()}` (or a caller-supplied `projectName`), which is fine — but the port is passed
as `env.PORT` (`local-provider.ts:179`), and **environment variables are not visible in
`ps -o command=`**. The app id is not in argv either: it is the child's `cwd`, and `cwd` is not in
the command line.

So as things stand today, an argv-based identity proof would match **nothing**. Two options:

1. **Move the port into argv.** `startProcess('npm', ['run', 'dev', '--', '--port', String(port)])`
   — Vite accepts it, and the row's port then appears in the command line exactly as Tovu-Runner's
   does.
2. **Prove identity from the project root instead**, read out-of-band rather than from argv:
   `lsof -a -p <pid> -d cwd -Fn` gives a process's cwd on macOS/Linux, and the uuid in the path is
   already globally unique. This is stronger than Tovu's substring match and needs no launch-spec
   change — but it is a second OS command, with the same fail-closed treatment.

Recommend (1) plus (2) as corroboration: the port in argv is one line, and the two together mean
neither a recycled pid nor a coincidentally-similar command line can be mistaken for an app.

Note that the sandbox now pins its own runtime (`runtime.ts`, added 2026-09-05): `runtimeCommand`
rewrites `npm` to `<runtime.nodeBin> <npmCli> …` (`runtime.ts:260-277`) and prepends the runtime's
`bin` to `PATH` (`:279-285`). This *helps* — the command line is now a resolved absolute Node path
rather than whatever `PATH` produced, so it is stable across boots — but it supplies neither the app
id nor the port. It does not remove the need for either option above.

Whichever is chosen, write the spawn-a-real-process test named in §5.4. This invariant spans
`local-provider.ts`, `local-session.ts`, and the supervisor; nothing but a test holds it together.

### 6.5 `reconcile()` — the port, step by step

Call it at server boot **before any route is mounted** (Tovu-Runner: `main.ts:327`, awaited).

```
for each row where status ∈ {'starting','running','stopping'} and not in the live map:
  1. resolveOrphanPid(row):
       if last_pid is recorded:
         pid = isProcessAlive(last_pid) && isAppProcess(last_pid, row) ? last_pid : null
         listenerRuledOut = false
         # TERMINAL. Do not fall through to the port probe.
       else:
         listener = findPortListenerPid(row.port)      # lsof -nP -iTCP:<port> -sTCP:LISTEN -t
         if listener is undefined:  pid = null, listenerRuledOut = false
         else:                      pid = isAppProcess(listener, row) ? listener : null
                                    listenerRuledOut = true
  2. if pid !== null and terminateOrphan(pid, row):
       -> status='stopped', last_pid=null, detail=null; event 'reconciled_orphan_reclaimed'
  3. else if port is now bindable:
       -> status='stopped', last_pid=null, detail=null; event 'reconciled_stale_status'
  4. else:
       -> status='failed', last_pid=pid, detail=buildPortConflictDetail(...)
          event 'reconcile_port_conflict'
```

`terminateOrphan`: SIGTERM → poll `isProcessAlive` every 100ms up to 5000ms → **re-run
`isAppProcess` before SIGKILL** → SIGKILL → 100ms → return liveness. Do not skip the re-proof.

Run rows in parallel (`Promise.all`) through the same per-key serialization the lifecycle verbs use,
or one stubborn orphan costs 5s × fleet size at boot (`project-provisioner.ts:867-870`).

**Never auto-start**, whatever `desired_state` says (`project-provisioner.ts:819-820`). Correcting
the status is enough to make the app startable again; auto-start is a separate product decision.

### 6.6 Reuse rather than rewrite

- `isProcessAlive` — import from `@jini-ai/sidecar`.
- `allocatePort` — already imported at `local-provider.ts:42`. Keep the shared `reserved` set
  (`:143`, used at `:156-160`), and persist the result so the preview URL is stable.
- Process spawning, group-detached SIGTERM→SIGKILL — already in
  `apps/server/src/sandbox/child-process.ts`. Do not reintroduce `desktop-host`.
- Health probe — Zana's `getPreview` (`local-session.ts:278-299`) is already one bounded HEAD
  request. Make the supervisor's "is it serving" check *the same predicate*, for the reason at
  `project-provisioner.ts:244-247`: two definitions of "up" produce an infinite tear-down/relaunch
  loop.

### 6.7 Also worth carrying over (small, cheap, each fixes a real bug)

- **`isInsideInstancesRoot`** (`project-provisioner.ts:536-549`) — containment check before a
  recursive delete, and it rejects the root itself so an empty `project_dir` cannot take the whole
  tree. Zana has `resolveInsideRoot` in `project-root.ts`; make sure the delete path uses it.
- **Delete the row last**, after the filesystem work (`project-provisioner.ts:596-599`): a crash
  midway leaves a visible app with missing files, not an invisible directory nothing can reach.
- **Delete is idempotent** — a missing row returns rather than throwing (`:557-559`).
- **Identity-checked map deletes, not presence-checked** (`:203-205`, `:273-276`): an unconditional
  `map.delete(id)` can discard a *newer* entry that took the slot during an await.
- **`expectedStop` before signalling** (`:527`, `:563`, `:605`): otherwise every deliberate stop is
  written to the event log as a crash.

---

## 7. The archive

`/Users/la/Programming/_archive-Tovu-Runner-presplit` holds **no registry prior art**. It is a
pre-split web/CMS tree (`web/src/{core,features,admin-shell,headless,...}`, plus `nextjs/` and
`vue/` variants) with no `src/main`, no Electron main process, no provisioner, and no process
supervision of any kind. A repo-wide grep for `reconcile|project-provisioner|isProjectSidecar`
across the archive returns two hits, both prose in
`ADS-memory/specs/001-admin-command-gateway/{spec-manifest.md,feature.spec.md}` —
unrelated to process reconciliation.

**The live repo is the only source, and this document is now its only record.**

---

## 8. Correction to `12-server-reuse-plan.md`

§7.2's bucket (d) — *"No prior art in Tovu **or** Jini. Zana invents it. — The **app registry**: N
apps ↔ their sandboxes ↔ their lifecycles ↔ where each one's data lives, surviving a server
restart"* (`12-server-reuse-plan.md:561-563`, repeated at `:59-60`, `:221-222`, `:721-722`) — **is
wrong on both halves.**

- **Tovu-Runner is the prior art**, and it is a close match: `project-provisioner.ts` (884 LOC) +
  `project-registry.ts` (310 LOC) + `contracts/project.ts` (79 LOC) is a keyed pool of N local apps,
  each with a port and a URL, persisted in SQLite, with boot-time reconciliation against the real
  machine. That is the Stage 5b acceptance criterion — *"restarting the server re-attaches or
  cleanly re-boots both"* (`:483`) — already implemented once.
- **Jini has the primitives**, in `@jini-ai/sidecar`'s `daemon-registry` (§4.1) — which Zana already
  depends on and which already encodes the "verify, don't just trust the file" rule, just for one
  record instead of N.

What Zana genuinely invents is narrower than the plan claims: the eviction policy and the
concurrency budget (`:477`), and the generic entity port (the other bucket-(d) item, untouched by
this report).

The plan's §5b instinct to build this by *"generalizing Tovu's `daemon-supervisor.ts` (720 LOC) from
one child to a keyed pool"* (`:476-480`) is still sound for the **respawn** logic — crash-loop cap,
backoff ladder, `ensureStarted()` cooldown, none of which Tovu-Runner has (it never auto-restarts).
Tovu-Runner supplies the half `daemon-supervisor.ts` cannot: **durable keyed identity and boot-time
reconciliation against a machine that has moved on.** The two are complementary, and neither alone
is the registry.

---

## Handoff

**Inputs used:** Tovu-Runner source (files listed in the Sampling Notice); Zana's
`apps/server/src/sandbox/*`; `@jini-ai/{sidecar,sqlite,desktop-host}` shipped type declarations and
`dist` JS; `12-server-reuse-plan.md`.

**Output:** this document. Sections 1–4 are the extraction; §6 is implementation-ready; §8 corrects
a design-doc assertion that would otherwise cost Zana a from-scratch design.

**Risks:**
- The identity invariant (§6.4) is a two-file coupling with no test in the original. Zana must add
  one or inherit a silent failure.
- Zana's current spawn puts neither the app id nor the port in argv (`local-provider.ts:179`; the
  id is the child's `cwd`), so an argv identity proof matches nothing as written today (§6.4).
  Decide port-in-argv vs. cwd-probing before implementing.
- `@jini-ai/sqlite`'s `openDatabase` singleton (§1.5) fails silently if called twice with different
  paths. Verified live in Zana's own `node_modules`.

**Suggested next assignee:** Software Architect — §6 is a design sketch, not an ADR, and the
identity-proof decision in §6.4 plus the `openDatabase` ownership invariant in §6.3 are both
architectural. Then Programmer for Stage 5b, working from §6.
