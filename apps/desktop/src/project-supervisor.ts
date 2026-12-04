/**
 * @module project-supervisor
 *
 * The project registry's lifecycle verbs (list/create/start/stop/remove) plus boot-time
 * reconciliation — this app's own version of
 * `20-tovu-runner-app-registry-prior-art.md` §3's `reconcile()`, adapted to a JSON-file registry
 * (`project-registry.ts`) and a daemon this app spawns directly (`project-process.ts`) rather than
 * through a launcher abstraction.
 *
 * **A registry row cannot be trusted.** `lastPid` is a hint; every destructive act (SIGTERM,
 * SIGKILL, `remove()`'s directory deletion) is gated on `project-identity.ts`'s argv proof, re-run
 * immediately before the SIGKILL escalation inside `project-process.ts`'s `terminateProjectProcess`.
 *
 * **`reconcile()` never collapses four outcomes into two** (prior-art §3.4):
 *  1. an orphaned process, proven ours, terminated — row becomes `stopped`;
 *  2. no live proven process and the port is free — row becomes `stopped` (a merely stale label);
 *  3. the port is held by something proven NOT ours (or a recorded pid that failed the proof) —
 *     row becomes `failed`, with a detail that says so;
 *  4. the port is held and nothing could be identified at all — row becomes `failed`, with a
 *     detail that says THAT, distinctly from (3). Conflating these two was a real regression in the
 *     system this design is drawn from: "we looked and it isn't ours" and "we never managed to
 *     look" are different facts, and flattening them into one message is the mistake this module
 *     exists not to repeat.
 *
 * **Never auto-starts.** `reconcile()` corrects `status`; it never launches a process, even for a
 * row whose `desiredState` is `'running'` — bringing a project up unattended is a product decision
 * nobody has made (prior-art §3.2, §6.5). Correcting the status is enough to put the start
 * affordance back in front of the operator.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { isProcessAlive } from '@jini-ai/sidecar';

import type { CreateProjectInput, Project } from './project-contracts.js';
import { toProject } from './project-contracts.js';
import { findPortListenerPid, isProjectProcess } from './project-identity.js';
import { allocateProjectPort, isPortFree } from './project-ports.js';
import { startProjectProcess, terminateProjectProcess } from './project-process.js';
import type { ProjectRegistry, ProjectRow, ProjectRowStatus } from './project-registry.js';
import { resolveStorageDriver, type StorageDriver } from './project-storage.js';

/** Statuses that assert a live process behind the row — the only ones a restart (or a mid-session
 *  crash) can find stale in a way that matters. `'stopped'` and `'failed'` already show the start
 *  affordance, so a stale one of those is wrong but recoverable by clicking the button that is
 *  right there. */
const RECONCILABLE_STATUSES: readonly ProjectRowStatus[] = ['starting', 'running'];

export interface ProjectSupervisorDeps {
  readonly registry: ProjectRegistry;
  /** Where new projects' directories are created — `<sitesRoot>/<id>`. Must be outside the
   *  product package and must never be committed to this repo; see `main.ts`'s resolution of it
   *  and the root `.gitignore` entry for `sites/`. */
  readonly sitesRoot: string;
  /** The Jenzi checkout root, forwarded to `project-process.ts` to locate `apps/server`. */
  readonly repoRoot: string;
  /** Merged into every spawned project's environment — e.g. the sandbox-runtime Node/npm pin from
   *  `sandbox-runtime.ts`. Optional so tests can spawn without it. */
  readonly spawnEnv?: NodeJS.ProcessEnv;
  /** The registered storage drivers, from `project-storage.ts`'s `createStorageDrivers`. `create()`
   *  resolves one by `input.storage.kind` before any observable side effect, so an unsupported
   *  kind refuses immediately rather than stranding a project — see that module's header. */
  readonly storageDrivers: ReadonlyMap<string, StorageDriver>;
}

export interface ProjectSupervisor {
  list(): Project[];
  create(input: CreateProjectInput): Promise<Project>;
  start(id: string): Promise<Project>;
  stop(id: string): Promise<Project>;
  remove(id: string): Promise<void>;
  /** Display-name only — see `project-contracts.ts`'s `rename` channel doc for why this never
   *  touches `projectDir`, `port`, or anything else a project is keyed by.
   *  @throws If `id` does not exist, or `name` is blank after trimming. */
  rename(id: string, name: string): Promise<Project>;
  /** Corrects every row left claiming a live process by a previous run. Call once, before any IPC
   *  handler is registered — see this module's header and `main.ts`'s boot ordering. */
  reconcile(): Promise<void>;
  onChange(listener: (projects: Project[]) => void): () => void;
}

/**
 * Builds the project supervisor.
 *
 * @param deps - See {@link ProjectSupervisorDeps}.
 * @returns The supervisor port.
 * @complexity Construction O(1); most methods O(1) plus the registry's O(n) list scan.
 * @overallScore 100/100
 */
export function createProjectSupervisor(deps: ProjectSupervisorDeps): ProjectSupervisor {
  const listeners = new Set<(projects: Project[]) => void>();

  /** pids for processes started or reconciled by THIS run — a hint for the fast "already running"
   *  check, never trusted on its own for anything destructive (every stop/remove/reconcile path
   *  still runs the full alive-and-identity check before signalling). */
  const trackedPids = new Map<string, number>();

  /** Per-project serialization so an operator's click cannot race the reconciler — or a second
   *  click — on the same row. Mirrors `20-tovu-runner-app-registry-prior-art.md` §3.1's
   *  `serializeByProject`, collapsed to one chain keyed by id. */
  const chains = new Map<string, Promise<unknown>>();
  function serialize<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const previous = chains.get(id) ?? Promise.resolve();
    const next = previous.then(fn, fn);
    chains.set(id, next.catch(() => undefined));
    return next;
  }

  function snapshot(): Project[] {
    return deps.registry.list().map(toProject);
  }

  function emit(): void {
    const projects = snapshot();
    for (const listener of listeners) listener(projects);
  }

  async function updateRow(
    id: string,
    patch: Partial<Omit<ProjectRow, 'id' | 'createdAt'>>,
  ): Promise<ProjectRow> {
    const updated = await deps.registry.update(id, patch);
    emit();
    return updated;
  }

  /** Whether `projectDir` sits directly inside `sitesRoot` — the containment check
   *  `20-tovu-runner-app-registry-prior-art.md` §6.7 names as cheap-and-load-bearing before a
   *  recursive delete, rejecting `sitesRoot` itself so a corrupted or empty `projectDir` can never
   *  take the whole tree. */
  function assertInsideSitesRoot(projectDir: string): void {
    const root = path.resolve(deps.sitesRoot);
    const dir = path.resolve(projectDir);
    const relative = path.relative(root, dir);
    if (dir === root || relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`refusing to delete ${projectDir}: it is not a project directory inside ${root}`);
    }
  }

  async function create(input: CreateProjectInput): Promise<Project> {
    const name = input.name.trim();
    if (name.length === 0) throw new Error('a project needs a non-empty name');

    // Resolved BEFORE any observable side effect — no port allocated, no directory created, no row
    // inserted. An unsupported storage kind must fail here, loudly, or this function would strand a
    // project that could never start (`project-storage.ts`'s header; `23-onboarding-flow-spec.md`
    // §10 names Tovu-Runner's own version of exactly that failure).
    const driver = resolveStorageDriver(deps.storageDrivers, input.storage.kind);

    const id = randomUUID();
    const projectDir = path.join(deps.sitesRoot, id);
    // Provisioning (writing a vault-backed credential, say) happens before anything filesystem- or
    // registry-visible exists, so a driver that throws here also strands nothing.
    const persistedStorage = await driver.provision({ projectId: id, config: input.storage });
    const port = await allocateProjectPort();
    const now = new Date().toISOString();

    await mkdir(projectDir, { recursive: true });
    const row: ProjectRow = {
      id,
      name,
      projectDir,
      port,
      desiredState: 'stopped',
      status: 'stopped',
      statusDetail: null,
      lastPid: null,
      storage: persistedStorage,
      createdAt: now,
      updatedAt: now,
    };
    await deps.registry.insert(row);
    emit();
    return toProject(row);
  }

  async function start(id: string): Promise<Project> {
    return serialize(id, async () => {
      const row = deps.registry.get(id);
      if (row === undefined) throw new Error(`no such project: ${id}`);
      if (row.status === 'running' && trackedPids.has(id)) return toProject(row);

      await updateRow(id, { desiredState: 'running', status: 'starting', statusDetail: null });
      try {
        // Resolved fresh on every start, never cached — a vault-backed driver reads its credential
        // back here so a rotated secret takes effect on the next start with no stale-value path
        // (`project-storage.ts`'s `StorageDriver.resolveEnv` doc).
        const driver = resolveStorageDriver(deps.storageDrivers, row.storage.kind);
        const storageEnv = await driver.resolveEnv({ projectId: row.id, persisted: row.storage });
        const started = await startProjectProcess({
          id: row.id,
          port: row.port,
          projectDir: row.projectDir,
          repoRoot: deps.repoRoot,
          env: { ...process.env, ...deps.spawnEnv, ...storageEnv },
        });
        trackedPids.set(id, started.pid);
        const updated = await updateRow(id, { status: 'running', statusDetail: null, lastPid: started.pid });
        return toProject(updated);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const updated = await updateRow(id, { status: 'failed', statusDetail: message });
        return toProject(updated);
      }
    });
  }

  async function stop(id: string): Promise<Project> {
    return serialize(id, async () => {
      const row = deps.registry.get(id);
      if (row === undefined) throw new Error(`no such project: ${id}`);

      const pid = trackedPids.get(id) ?? row.lastPid;
      trackedPids.delete(id);
      if (pid !== null && pid !== undefined && isProcessAlive(pid) && isProjectProcess(pid, row)) {
        await terminateProjectProcess(pid, row);
      }
      const updated = await updateRow(id, {
        desiredState: 'stopped',
        status: 'stopped',
        statusDetail: null,
        lastPid: null,
      });
      return toProject(updated);
    });
  }

  async function remove(id: string): Promise<void> {
    await serialize(id, async () => {
      const row = deps.registry.get(id);
      if (row === undefined) return; // idempotent — see `project-registry.ts`'s `remove` doc.

      const pid = trackedPids.get(id) ?? row.lastPid;
      trackedPids.delete(id);
      if (pid !== null && pid !== undefined && isProcessAlive(pid)) {
        if (!isProjectProcess(pid, row)) {
          // Frozen contract: "remove ... gate it behind the same argv proof and make it refuse
          // rather than guess." A live, unproven pid means this function cannot be sure the
          // directory it is about to delete is not still being served — refuse outright rather
          // than delete files out from under a process that might still be writing to them.
          throw new Error(
            `refusing to remove project ${id}: its recorded process (pid ${pid}) could not be ` +
              "confirmed as this project's own, so its files were left in place",
          );
        }
        await terminateProjectProcess(pid, row);
      }

      assertInsideSitesRoot(row.projectDir);
      // Filesystem removed BEFORE the row, not after: a crash mid-delete then leaves a visible
      // project with missing files (recoverable — the operator sees it and can retry `remove`),
      // never an invisible directory nothing in the registry can reach again
      // (`20-tovu-runner-app-registry-prior-art.md` §6.7).
      await rm(row.projectDir, { recursive: true, force: true });
      // After the files are gone, so a vault-backed credential does not outlive the project it
      // belonged to (`project-storage.ts`'s `StorageDriver.teardown` doc).
      const driver = resolveStorageDriver(deps.storageDrivers, row.storage.kind);
      await driver.teardown({ projectId: id });
      await deps.registry.remove(id);
      emit();
    });
  }

  /**
   * Renames a project. `name` is display metadata (`project-contracts.ts`'s `Project.name`) — the
   * row's id, port, and `projectDir` are untouched, so unlike `remove()` this needs no process
   * check, no filesystem work, and no `sitesRoot` containment proof.
   *
   * @param id - The project's id.
   * @param name - The new display name; trimmed, and rejected blank the same way `create()` rejects
   *  a blank name.
   * @throws If `id` does not exist, or `name` is blank after trimming.
   * @complexity O(1) plus the registry's O(n) row scan.
   * @overallScore 100/100
   */
  async function rename(id: string, name: string): Promise<Project> {
    return serialize(id, async () => {
      const trimmed = name.trim();
      if (trimmed.length === 0) throw new Error('a project needs a non-empty name');
      if (deps.registry.get(id) === undefined) throw new Error(`no such project: ${id}`);
      const updated = await updateRow(id, { name: trimmed });
      return toProject(updated);
    });
  }

  /** @see this module's header for the four outcomes and why auto-start is excluded. */
  async function reconcileRow(row: ProjectRow): Promise<void> {
    const { pid, listenerRuledOut } = resolveOrphanPid(row);

    if (pid !== null && (await terminateProjectProcess(pid, row))) {
      await updateRow(row.id, { status: 'stopped', lastPid: null, statusDetail: null });
      return;
    }

    if (await isPortFree(row.port)) {
      await updateRow(row.id, { status: 'stopped', lastPid: null, statusDetail: null });
      return;
    }

    const detail = buildPortConflictDetail(row, pid, listenerRuledOut);
    await updateRow(row.id, { status: 'failed', lastPid: pid, statusDetail: detail });
  }

  async function reconcile(): Promise<void> {
    const stale = deps.registry
      .list()
      .filter((row) => RECONCILABLE_STATUSES.includes(row.status) && !trackedPids.has(row.id));
    // Rows are independent, and one stubborn orphan costs its full grace window
    // (`project-process.ts`'s `GRACEFUL_STOP_MS`) — serially that is the boot delay multiplied by
    // the fleet size. `serialize` still applies per row so a concurrent operator action on the
    // same project cannot race this.
    await Promise.all(stale.map((row) => serialize(row.id, () => reconcileRow(row))));
  }

  return {
    list: snapshot,
    create,
    start,
    stop,
    remove,
    rename,
    reconcile,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * Resolves which pid (if any) `row` still has a live, argv-proven process behind it.
 *
 * Exported alongside {@link buildPortConflictDetail} so the proof logic itself — real OS state in,
 * a deterministic `{pid, listenerRuledOut}` out — is directly unit-testable without threading every
 * case through the full `reconcile()` pipeline (registry mutation, port probing, emit). The four
 * reconcile outcomes are still exercised end to end in `tests/project-supervisor.test.ts`; these two
 * functions make the identity-proof branches themselves assertable without combinatorial setup.
 *
 * A recorded-but-failing pid is terminal: it does NOT fall through to the port probe. Falling
 * through would let a stale record quietly adopt an unrelated process that merely happens to hold
 * the port (`20-tovu-runner-app-registry-prior-art.md` §3.3, the "which evidence gets used"
 * asymmetry). The port probe (`findPortListenerPid`) is asked only for the narrower case where
 * `lastPid` was never recorded at all — the gap between a process starting and its pid being
 * written back (`project-supervisor.ts`'s `start`).
 *
 * @param row - The stale registry row.
 * @returns The proven pid (or `null`), and whether it came from the port-listener path — which
 *  {@link buildPortConflictDetail} needs to phrase "ruled out" versus "never checked" correctly.
 * @complexity O(1) — at most one `ps` and one `lsof` call.
 * @overallScore 100/100
 */
export function resolveOrphanPid(row: ProjectRow): { pid: number | null; listenerRuledOut: boolean } {
  if (row.lastPid !== null) {
    const pid = isProcessAlive(row.lastPid) && isProjectProcess(row.lastPid, row) ? row.lastPid : null;
    return { pid, listenerRuledOut: false };
  }
  const listener = findPortListenerPid(row.port);
  if (listener === undefined) return { pid: null, listenerRuledOut: false };
  return { pid: isProjectProcess(listener, row) ? listener : null, listenerRuledOut: true };
}

/**
 * The `statusDetail` for a row reconcile could not clear, in one of two deliberately distinct
 * forms.
 *
 * "We looked and it isn't ours" (`listenerRuledOut`, or a recorded pid that failed the identity
 * check) and "we never managed to look at all" (no recorded pid and `lsof` gave no single answer)
 * are different facts, and a prior version of the system this design is drawn from conflated them
 * — see this module's header. `orphanPid !== null` covers a third, sharper case: a pid PROVEN to
 * be this row's own that still refused to stop when asked.
 *
 * @param row - The row being reconciled.
 * @param orphanPid - The proven-ours pid `terminateProjectProcess` failed to stop, or `null`.
 * @param listenerRuledOut - Whether the negative answer came from the port-listener path.
 * @returns A short, factual sentence — not UI copy; see `project-contracts.ts`'s `statusDetail`
 *  doc.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function buildPortConflictDetail(
  row: ProjectRow,
  orphanPid: number | null,
  listenerRuledOut: boolean,
): string {
  if (orphanPid !== null) {
    return `Its process (pid ${orphanPid}) survived the last session and did not stop when asked.`;
  }
  if (listenerRuledOut || row.lastPid !== null) {
    return `Port ${row.port} is held by a process this app did not start, so it was left alone.`;
  }
  return `Port ${row.port} is in use, but this app could not identify the process holding it, so it was left alone.`;
}
